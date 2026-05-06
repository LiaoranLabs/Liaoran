/**
 * Project service — DB operations for projects in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/project.ts. Single-user
 * model is preserved (every project in a user's D1 belongs to that user).
 * Legacy bits not present in the cloud rebuild yet:
 *   - persona/agent creation (Phase 2 agent runtime work)
 *   - workspace filesystem materialization (Phase 3)
 *   - broadcastToProject (Phase 4 WS fanout)
 * These hooks land as adapter parameters when their phase ships.
 */

import { eq, isNull } from "drizzle-orm";
import * as schema from "../db/user/schema";

export type UserDb = {
  insert: <T extends typeof schema.projects | typeof schema.projectWorkspaces>(
    table: T,
  ) => never;
} & Record<string, unknown>;

// Loose typing — proxyDrizzle's inferred client doesn't expose the same
// shape as drizzle-orm's d1 client. Until we plumb a sharper UserDb
// type, keep service signatures permissive and let TS narrow at the
// call site. See apps/cloud/src/lib/user-db.ts.
// biome-ignore lint/suspicious/noExplicitAny: see comment
type Db = any;

export class UserInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserInputError";
  }
}

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

const toIntFlag = (v: boolean | null | undefined): number | null =>
  v === undefined ? null : v ? 1 : null;

export async function listUserProjects(
  db: Db,
  options: { includeArchived?: boolean } = {},
) {
  const includeArchived = options.includeArchived === true;
  let rows = await db
    .select()
    .from(schema.projects)
    .where(isNull(schema.projects.deletedAt));
  if (!includeArchived) {
    rows = rows.filter((r: typeof schema.projects.$inferSelect) => r.archivedAt == null);
  }
  return rows.map((p: typeof schema.projects.$inferSelect) => ({
    ...p,
    role: "admin" as const,
  }));
}

export async function getProject(db: Db, projectId: string) {
  const [project] = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId))
    .limit(1);
  if (!project) return null;
  return { ...project, role: "admin" as const };
}

export interface CreateProjectInput {
  name: string;
  description?: string | null;
  backgroundUrl?: string | null;
  workspacePath: string;
  status?: string;
  supportNotes?: string | null;
  isSequential?: boolean;
  isFocused?: boolean;
}

export async function createProject(
  db: Db,
  input: CreateProjectInput,
): Promise<{
  project: typeof schema.projects.$inferSelect;
  pmAgentId: string | null;
}> {
  const [project] = await db
    .insert(schema.projects)
    .values({
      name: input.name,
      description: input.description ?? null,
      backgroundUrl: input.backgroundUrl ?? null,
      status: input.status ?? "active",
      supportNotes: input.supportNotes ?? null,
      isSequential: toIntFlag(input.isSequential),
      isFocused: toIntFlag(input.isFocused),
    })
    .returning();
  if (!project) throw new Error("createProject: insert returned no row");
  await db.insert(schema.projectWorkspaces).values({
    projectId: project.id,
    name: "default",
    path: input.workspacePath,
    isDefault: 1,
  });
  return { project, pmAgentId: null };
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
  const [updated] = await db
    .update(schema.projects)
    .set(patch)
    .where(eq(schema.projects.id, projectId))
    .returning();
  return updated ?? null;
}

export async function archiveProject(db: Db, projectId: string) {
  await db
    .update(schema.projects)
    .set({ archivedAt: sqliteNow(), updatedAt: sqliteNow() })
    .where(eq(schema.projects.id, projectId));
}

export async function unarchiveProject(db: Db, projectId: string) {
  await db
    .update(schema.projects)
    .set({ archivedAt: null, updatedAt: sqliteNow() })
    .where(eq(schema.projects.id, projectId));
}

export async function deleteProject(db: Db, projectId: string) {
  // Hard delete here mirrors apps/server's deleteProject — soft-delete
  // semantics via deletedAt are reserved for tasks. Per-user model means
  // the user always owns the project, so no membership cleanup needed.
  await db.delete(schema.projects).where(eq(schema.projects.id, projectId));
}
