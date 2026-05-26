/**
 * Project service — DB operations for projects in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/project.ts. Single-user
 * model is preserved (every project in a user's D1 belongs to that user).
 *
 * Differences from the legacy version:
 *   - `db: Db` is the first arg on every exported function. Routes wrap
 *     with withAuthedUserDb to obtain the per-user drizzle client.
 *   - The legacy `users` table is gone in the per-user DB (humans live
 *     in the control plane DB; bots became `agents`). Every spot that
 *     joined `users` to enrich a row now joins `agents` (PM lookup) or
 *     drops the join and surfaces the raw text user-id (members).
 *   - Filesystem workspace materialization is dropped — `path` in
 *     project_workspaces is now an opaque cloud-side identifier.
 *   - WS broadcasts are a route-level concern in the cloud rebuild
 *     (broadcastToUser). Service stays pure DB.
 */

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { DEFAULT_PERSONAS } from "../lib/personas";
import * as schema from "../db/user/schema";
import {
  normalizeDefaultPersonaBotConfig,
  parseBotConfig,
} from "./agent";

import type { UserDb as Db } from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

// ── Default workspace path derivation ────────────────────────
//
// Every project gets one `project_workspaces` row on create whose
// `path` is the directory the project lives in inside the user's
// shared UserWorkspace. The path is what the agent and the user both
// see — no UUID, no resolver layer. Default convention is
// `/projects/<sanitized-name>/`; the user can edit the workspace's
// path later via the project workspace settings UI (renaming the
// project's display name doesn't auto-mv the directory).

function sanitizeForPath(name: string): string {
  const lower = name.toLowerCase().normalize("NFKD");
  const dashed = lower.replace(/[^a-z0-9]+/g, "-");
  const trimmed = dashed.replace(/^-+|-+$/g, "");
  return trimmed.slice(0, 64).replace(/-+$/, "") || "project";
}

/**
 * Pick a default `/projects/<segment>/` path that doesn't collide
 * with any existing project_workspaces row. Appends -2, -3, … on
 * collision (Finder-style).
 */
async function pickDefaultWorkspacePath(
  db: Db,
  name: string,
): Promise<string> {
  const base = sanitizeForPath(name);
  async function pathExists(candidate: string): Promise<boolean> {
    const rows = await db
      .select({ id: schema.projectWorkspaces.id })
      .from(schema.projectWorkspaces)
      .where(eq(schema.projectWorkspaces.path, candidate))
      .limit(1);
    return rows.length > 0;
  }
  let candidate = `/projects/${base}/`;
  if (!(await pathExists(candidate))) return candidate;
  for (let n = 2; n < 1_000; n++) {
    candidate = `/projects/${base}-${n}/`;
    if (!(await pathExists(candidate))) return candidate;
  }
  return `/projects/${base}-${crypto.randomUUID().slice(0, 6)}/`;
}

const toIntFlag = (v: boolean | null | undefined): number | null =>
  v === undefined || v === null ? null : v ? 1 : null;

// ── Error Classes ────────────────────────────────────────

export class UserInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserInputError";
  }
}

// ── Projects ─────────────────────────────────────────────

export async function listUserProjects(
  db: Db,
  options: { includeArchived?: boolean } = {},
) {
  // Single-user-per-database: all projects belong to the single user.
  // Order by user-chosen orderNum (NULLS LAST), createdAt as the
  // tiebreaker so newly-created rows without an explicit order land
  // after the explicitly-ordered ones in creation order.
  let rows = (await db
    .select()
    .from(schema.projects)
    .where(isNull(schema.projects.deletedAt))
    .orderBy(
      sql`${schema.projects.orderNum} IS NULL`,
      asc(schema.projects.orderNum),
      asc(schema.projects.createdAt),
    )) as Array<typeof schema.projects.$inferSelect>;
  if (!options.includeArchived) {
    rows = rows.filter((r) => r.archivedAt == null);
  }
  return rows.map((p) => ({ ...p, role: "admin" as const }));
}

export async function getProjectById(db: Db, projectId: string) {
  const [project] = (await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), isNull(schema.projects.deletedAt)))
    .limit(1)) as Array<typeof schema.projects.$inferSelect>;
  return project ?? null;
}

export async function getProject(db: Db, projectId: string) {
  // Single-user-per-database: no membership check needed.
  const project = await getProjectById(db, projectId);
  if (!project) return null;
  return { ...project, role: "admin" as const };
}

export interface CreateProjectInput {
  name: string;
  description?: string | null;
  backgroundUrl?: string | null;
  status?: string;
  supportNotes?: string | null;
  isSequential?: boolean;
  isFocused?: boolean;
  provider?: string;
  model?: string;
  personas?: string[];
}

export async function createProject(
  db: Db,
  input: CreateProjectInput,
): Promise<{
  project: typeof schema.projects.$inferSelect;
  pmAgentId: string | null;
}> {
  const personaKeys = input.personas ?? [];
  for (const key of personaKeys) {
    if (!DEFAULT_PERSONAS[key]) {
      throw new UserInputError(`Unknown persona: ${key}`);
    }
  }

  const provider = input.provider ?? "ollama";
  const model = input.model ?? "qwen2.5:7b";

  const [project] = (await db
    .insert(schema.projects)
    .values({
      name: input.name,
      description: input.description ?? null,
      backgroundUrl: input.backgroundUrl ?? null,
      status: input.status ?? "active",
      supportNotes: input.supportNotes ?? null,
      isSequential: input.isSequential ? 1 : null,
      isFocused: input.isFocused ? 1 : null,
    })
    .returning()) as Array<typeof schema.projects.$inferSelect>;
  if (!project) throw new Error("createProject: insert returned no row");

  // Default project workspace row — `path` is the shell-native
  // directory the project lives in. Resolvers everywhere that need
  // "where do this project's files live?" read it from here.
  const wsPath = await pickDefaultWorkspacePath(db, input.name);
  await db.insert(schema.projectWorkspaces).values({
    projectId: project.id,
    name: "default",
    path: wsPath,
    isDefault: 1,
  });

  // Persona-driven agent seed. Mirrors the legacy
  // `db.transaction((tx) => { ... })` block — D1 doesn't expose a
  // multi-statement transaction here, so we do the inserts serially.
  // If the worker fails mid-way the project still exists; this matches
  // the server behaviour after the FS-side createWorkspace ran.
  const createdAgents: { id: string; persona: string }[] = [];
  for (const key of personaKeys) {
    const preset = DEFAULT_PERSONAS[key];
    if (!preset) continue;
    const tools = preset.tools ?? [];
    const id = crypto.randomUUID();
    const rawConfig = {
      provider,
      model,
      persona: key,
      systemPrompt: preset.systemPrompt,
      tools,
    };
    const botConfig = JSON.stringify(
      normalizeDefaultPersonaBotConfig(rawConfig) ?? rawConfig,
    );

    await db.insert(schema.agents).values({
      id,
      name: preset.persona,
      botConfig,
    });
    createdAgents.push({ id, persona: key });
  }

  let pmAgentId: string | null = null;
  const pm = createdAgents.find((a) => a.persona === "manager");
  if (pm) {
    pmAgentId = pm.id;
    await db
      .update(schema.projects)
      .set({ pmAgentId })
      .where(eq(schema.projects.id, project.id));
  }

  // GTD: no default board/sections — users create sections manually.
  // Default skills are installed by agentService.createAgent at agent
  // creation time, not here.

  return { project: { ...project, pmAgentId }, pmAgentId };
}

export interface UpdateProjectFields {
  name?: string;
  description?: string | null;
  backgroundUrl?: string | null;
  pmAgentId?: string | null;
  status?: string;
  supportNotes?: string | null;
  isSequential?: boolean | null;
  isFocused?: boolean | null;
  orderNum?: number | null;
}

export async function updateProjectFields(
  db: Db,
  projectId: string,
  fields: UpdateProjectFields,
) {
  const { isSequential, isFocused, ...rest } = fields;
  const patch: Record<string, unknown> = {
    ...rest,
    updatedAt: sqliteNow(),
  };
  if (isSequential !== undefined)
    patch.isSequential = isSequential === true ? 1 : null;
  if (isFocused !== undefined)
    patch.isFocused = isFocused === true ? 1 : null;

  const [updated] = (await db
    .update(schema.projects)
    .set(patch)
    .where(eq(schema.projects.id, projectId))
    .returning()) as Array<typeof schema.projects.$inferSelect>;

  return updated ?? null;
}

export async function deleteProject(db: Db, projectId: string): Promise<void> {
  // Soft delete — set both deletedAt and status="delete" so either
  // signal alone identifies the row, and the pair makes intent
  // unambiguous (archive sets archivedAt + status="archived"; delete
  // sets deletedAt + status="delete" — the two never overlap).
  // Per-task LiaoranTaskAgent DOs are
  // still hard-wiped by purgeProjectArtifacts at the route layer to
  // free storage; child rows (tasks, sections, project_workspaces)
  // stay in D1 because FK cascade only fires on a hard delete.
  const now = new Date().toISOString();
  await db
    .update(schema.projects)
    .set({ deletedAt: now, status: "delete", updatedAt: now })
    .where(eq(schema.projects.id, projectId));
}

export async function getProjectPmAgentId(
  db: Db,
  projectId: string,
): Promise<string | null> {
  const [project] = (await db
    .select({ pmAgentId: schema.projects.pmAgentId })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId))) as Array<{
    pmAgentId: string | null;
  }>;
  return project?.pmAgentId ?? null;
}

// ── Membership stubs ──────────────────────────────────────
// The per-user D1 has no `users` or `project_members` table — there's
// only one human (the DB owner) and they're "admin" of every project.
// These stubs keep the signatures used by call sites that still ask
// "what's the user's role on this project?".

/** Single-user DB — always returns admin membership. */
export async function getMembership(_db: Db, _projectId: string, _userId: string) {
  return { role: "admin" as const };
}

/** Single-user DB — always returns admin. */
export async function requireAdmin(_db: Db, _projectId: string, _userId: string) {
  return { role: "admin" as const };
}

/**
 * Single-user DB — there's no `users` table to enrich from, so we can't
 * return a populated member row the way apps/server did. The route-level
 * caller is expected to inject the current user's profile from the
 * control plane DB. This stub returns an empty list; callers that still
 * depend on this should be migrated to read the user from auth context.
 */
export async function listMembers(_db: Db, _projectId: string) {
  return [] as Array<{
    id: string;
    projectId: string;
    userId: string;
    role: "admin";
    createdAt: string | null;
  }>;
}

// ── Public agents (legacy project-agent compatibility) ───
//
// In the cloud per-user DB, agents live in their own table (not
// users-with-isBot=1). The /projects/:id/agents endpoints are kept for
// compatibility with apps/web — they expose the user's full agent list
// rather than a per-project subset, mirroring apps/server's behaviour.

export async function listProjectAgents(db: Db, projectId: string) {
  const agentRows = (await db
    .select({
      agentId: schema.agents.id,
      createdAt: schema.agents.createdAt,
      agent: {
        id: schema.agents.id,
        name: schema.agents.name,
        avatarUrl: schema.agents.avatarUrl,
        botConfig: schema.agents.botConfig,
      },
    })
    .from(schema.agents)) as Array<{
    agentId: string;
    createdAt: string | null;
    agent: {
      id: string;
      name: string;
      avatarUrl: string | null;
      botConfig: string | null;
    };
  }>;

  return agentRows
    .map((entry) => ({
      id: null as string | null,
      projectId,
      agentId: entry.agentId,
      createdAt: entry.createdAt,
      agent: {
        ...entry.agent,
        botConfig: normalizeDefaultPersonaBotConfig(
          parseBotConfig(entry.agent.botConfig),
        ),
      },
    }))
    .sort((a, b) => a.agent.name.localeCompare(b.agent.name));
}

export async function addAgentToProject(
  db: Db,
  projectId: string,
  agentId: string,
) {
  const [agent] = (await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.id, agentId))
    .limit(1)) as Array<{ id: string }>;

  if (!agent) return { ok: false as const, error: "Not an AI agent" };

  // The cloud rebuild keeps assignment metadata in the projectAgents
  // join table when present; idempotent insert mirrors the legacy
  // single-user behaviour where re-attaching a known agent is a no-op.
  await db
    .insert(schema.projectAgents)
    .values({ projectId, agentId })
    .onConflictDoNothing();

  return {
    ok: true as const,
    assignment: {
      id: null as string | null,
      projectId,
      agentId,
      createdAt: null as string | null,
    },
  };
}

export interface CreateProjectAgentInput {
  name: string;
  persona: string;
  provider: string;
  model: string;
  systemPrompt: string;
  tools: string[];
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
  ollamaBaseUrl?: string | null;
}

export async function createProjectAgent(
  db: Db,
  projectId: string,
  input: CreateProjectAgentInput,
) {
  // Defer to agent service — it owns the agents-table CRUD + nameSlug/
  // botConfig assembly. Imported lazily to avoid a circular import
  // (agent.ts -> project.ts in some future expansion).
  const { createAgent } = await import("./agent");
  const agent = await createAgent(db, {
    name: input.name,
    persona: input.persona,
    provider: input.provider,
    model: input.model,
    systemPrompt: input.systemPrompt,
    tools: input.tools,
    ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
    ...(input.ollamaBaseUrl ? { ollamaBaseUrl: input.ollamaBaseUrl } : {}),
  });

  return {
    id: null as string | null,
    projectId,
    agentId: agent.id,
    createdAt: null as string | null,
    agent,
  };
}

export async function removeAgentFromProject(
  db: Db,
  projectId: string,
  agentId: string,
): Promise<void> {
  await db
    .delete(schema.projectAgents)
    .where(
      and(
        eq(schema.projectAgents.projectId, projectId),
        eq(schema.projectAgents.agentId, agentId),
      ),
    );
}

export async function isAgentProjectPm(
  db: Db,
  projectId: string,
  agentId: string,
): Promise<boolean> {
  const pmId = await getProjectPmAgentId(db, projectId);
  return pmId === agentId;
}

export async function isAgentOnProject(
  db: Db,
  _projectId: string,
  agentId: string,
): Promise<boolean> {
  const [agent] = (await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.id, agentId))
    .limit(1)) as Array<{ id: string }>;
  return !!agent;
}

/** Project IDs where the given public agent can work, oldest first. */
export async function listProjectIdsForAgent(
  db: Db,
  agentId: string,
): Promise<string[]> {
  const [agent] = (await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.id, agentId))
    .limit(1)) as Array<{ id: string }>;
  if (!agent) return [];

  const rows = (await db
    .select({
      projectId: schema.projects.id,
      createdAt: schema.projects.createdAt,
    })
    .from(schema.projects)
    .orderBy(asc(schema.projects.createdAt))) as Array<{
    projectId: string;
    createdAt: string | null;
  }>;
  return rows.map((r) => r.projectId);
}

// ── Access helpers ────────────────────────────────────────

/** Single-user DB — returns all project IDs regardless of userId. */
export async function listUserProjectIds(
  db: Db,
  _userId: string,
): Promise<string[]> {
  const rows = (await db
    .select({ id: schema.projects.id })
    .from(schema.projects)) as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

export async function listAgentProjectIds(
  db: Db,
  agentId: string,
): Promise<string[]> {
  return listProjectIdsForAgent(db, agentId);
}

// ── Archive ───────────────────────────────────────────────

export async function archiveProject(
  db: Db,
  projectId: string,
): Promise<void> {
  await db
    .update(schema.projects)
    .set({ archivedAt: sqliteNow(), updatedAt: sqliteNow() })
    .where(eq(schema.projects.id, projectId));
}

export async function unarchiveProject(
  db: Db,
  projectId: string,
): Promise<void> {
  await db
    .update(schema.projects)
    .set({ archivedAt: null, updatedAt: sqliteNow() })
    .where(eq(schema.projects.id, projectId));
}
