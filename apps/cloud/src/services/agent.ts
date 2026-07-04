/**
 * Agent service — DB operations for agents in UserData SQLite.
 *
 * Cloud rebuild port of apps/server/src/services/agent.ts. The legacy
 * version stored agents as users rows with isBot=1 and a botConfig JSON
 * column. In cloud, the per-scope `agents` table is the actor directory:
 * human agents have botConfig=null, runnable AI agents have botConfig JSON.
 */

import { and, desc, eq, inArray, like, sql } from "drizzle-orm";
import { DEFAULT_PERSONAS } from "../lib/personas";
import { normalizeConfiguredTools } from "../lib/agent-tools/normalize";
import * as schema from "../db/user/schema";

import type { UserDb as Db } from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

export interface BotConfig {
  persona?: string;
  systemPrompt?: string;
  tools?: string[];
  provider?: string;
  model?: string;
  ollamaBaseUrl?: string;
  thinkingLevel?: string;
}

export function parseBotConfig(
  raw: string | null | undefined,
): BotConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed as BotConfig;
    return null;
  } catch {
    return null;
  }
}

export function isSystemDefaultPersonaKey(
  persona: string | null | undefined,
): persona is string {
  return !!persona && Object.hasOwn(DEFAULT_PERSONAS, persona);
}

export function normalizeDefaultPersonaBotConfig(
  config: BotConfig | null,
): BotConfig | null {
  if (!config) return null;
  const persona = config.persona;
  if (!isSystemDefaultPersonaKey(persona)) return normalizeBotConfigTools(config);
  const preset = DEFAULT_PERSONAS[persona];
  if (!preset) return normalizeBotConfigTools(config);
  return {
    ...config,
    persona,
    systemPrompt: preset.systemPrompt,
    tools: [...preset.tools],
  };
}

/**
 * Map retired tool names in a stored allowlist to their current
 * equivalents. Runs at this load/save chokepoint so every consumer —
 * turn wiring, the memory-extraction gate, the web tool picker — sees
 * only canonical names, and re-saving a config heals the stored row.
 * (Presets are canonical by construction, so the preset branch above
 * doesn't need it.)
 */
function normalizeBotConfigTools(config: BotConfig): BotConfig {
  if (!config.tools?.length) return config;
  const tools = normalizeConfiguredTools(config.tools);
  return tools.length === config.tools.length &&
    tools.every((name, i) => name === config.tools?.[i])
    ? config
    : { ...config, tools };
}

function rowToAgent(row: typeof schema.agents.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    avatarUrl: row.avatarUrl,
    botConfig: normalizeDefaultPersonaBotConfig(parseBotConfig(row.botConfig)),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// ── Agent CRUD ──────────────────────────────────────────

/**
 * The one place that encodes the human/AI distinction: runnable AI
 * agents carry a botConfig JSON, human agents share the table with
 * botConfig=null.
 */
export function agentIsRunnable(botConfig: unknown): boolean {
  return botConfig != null;
}

export interface ListAgentsFilters {
  persona?: string;
  includeHumans?: boolean;
}

export async function listAgents(db: Db, filters: ListAgentsFilters = {}) {
  let rows = (await db
    .select()
    .from(schema.agents)) as Array<typeof schema.agents.$inferSelect>;
  if (!filters.includeHumans) {
    rows = rows.filter((r) => agentIsRunnable(r.botConfig));
  }
  if (filters.persona) {
    rows = rows.filter((r) => {
      const cfg = normalizeDefaultPersonaBotConfig(parseBotConfig(r.botConfig));
      return cfg?.persona === filters.persona;
    });
  }
  return rows.map(rowToAgent);
}

export interface UpsertHumanAgentParams {
  id: string;
  name: string;
}

export async function upsertHumanAgent(
  db: Db,
  params: UpsertHumanAgentParams,
): Promise<void> {
  const now = sqliteNow();
  const name = params.name.trim() || "User";
  await db
    .insert(schema.agents)
    .values({
      id: params.id,
      name,
      avatarUrl: null,
      botConfig: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.agents.id,
      set: {
        name,
        updatedAt: now,
      },
    });
}

export async function getAgent(db: Db, id: string) {
  const [row] = (await db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, id))
    .limit(1)) as Array<typeof schema.agents.$inferSelect>;
  if (!row) return null;
  return rowToAgent(row);
}

export async function listAgentsByIds(db: Db, agentIds: string[]) {
  if (agentIds.length === 0) return [];
  const rows = (await db
    .select({
      id: schema.agents.id,
      name: schema.agents.name,
      botConfig: schema.agents.botConfig,
    })
    .from(schema.agents)
    .where(inArray(schema.agents.id, agentIds))) as Array<{
    id: string;
    name: string;
    botConfig: string | null;
  }>;

  return rows.map((row) => ({
    ...row,
    botConfig: normalizeDefaultPersonaBotConfig(parseBotConfig(row.botConfig)),
  }));
}

/**
 * Returns the raw runnable agent row (parity with server's getAgentUser,
 * which returned the bot-flagged users row).
 */
export async function getAgentUser(db: Db, agentId: string) {
  const [row] = (await db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, agentId))
    .limit(1)) as Array<typeof schema.agents.$inferSelect>;
  if (!row || !agentIsRunnable(row.botConfig)) return null;
  return row;
}

export interface CreateAgentParams {
  name: string;
  // Provider/model may be absent — agent starts unbound until the user
  // wires up an AI provider in Settings.
  provider?: string;
  model?: string;
  persona: string;
  systemPrompt: string;
  tools: string[];
  ollamaBaseUrl?: string;
  thinkingLevel?: string;
}

export async function createAgent(db: Db, params: CreateAgentParams) {
  const id = crypto.randomUUID();

  const rawConfig: BotConfig = {
    persona: params.persona,
    systemPrompt: params.systemPrompt,
    tools: params.tools,
    ...(params.provider ? { provider: params.provider } : {}),
    ...(params.model ? { model: params.model } : {}),
    ...(params.ollamaBaseUrl ? { ollamaBaseUrl: params.ollamaBaseUrl } : {}),
    ...(params.thinkingLevel ? { thinkingLevel: params.thinkingLevel } : {}),
  };
  const normalizedConfig =
    normalizeDefaultPersonaBotConfig(rawConfig) ?? rawConfig;
  const botConfig = JSON.stringify(normalizedConfig);

  const [row] = (await db
    .insert(schema.agents)
    .values({
      id,
      name: params.name,
      avatarUrl: null,
      botConfig,
    })
    .returning()) as Array<typeof schema.agents.$inferSelect>;

  // installDefaultSkills dropped: the server hook writes skill files to
  // the agent's home directory on disk. Cloud workers have no
  // filesystem, so default skills will need to be wired through R2 /
  // Durable Object storage when the run-trigger plumbing lands.

  return rowToAgent(row);
}

export interface UpdateAgentParams {
  name?: string;
  persona?: string;
  systemPrompt?: string;
  tools?: string[];
  provider?: string;
  model?: string;
  ollamaBaseUrl?: string;
  thinkingLevel?: string;
}

export async function updateAgent(
  db: Db,
  agentId: string,
  params: UpdateAgentParams,
) {
  const existing = await getAgent(db, agentId);
  if (!existing) return null;
  if (!agentIsRunnable(existing.botConfig)) return null;

  const existingConfig = existing.botConfig ?? {};
  const mergedConfig: BotConfig = {
    ...existingConfig,
    ...(params.persona !== undefined ? { persona: params.persona } : {}),
    ...(params.systemPrompt !== undefined
      ? { systemPrompt: params.systemPrompt }
      : {}),
    ...(params.tools !== undefined ? { tools: params.tools } : {}),
    ...(params.provider !== undefined ? { provider: params.provider } : {}),
    ...(params.model !== undefined ? { model: params.model } : {}),
    ...(params.ollamaBaseUrl !== undefined
      ? { ollamaBaseUrl: params.ollamaBaseUrl }
      : {}),
    ...(params.thinkingLevel !== undefined
      ? { thinkingLevel: params.thinkingLevel }
      : {}),
  };
  const normalizedConfig =
    normalizeDefaultPersonaBotConfig(mergedConfig) ?? mergedConfig;

  const updates: Record<string, unknown> = {
    botConfig: JSON.stringify(normalizedConfig),
    updatedAt: sqliteNow(),
  };
  if (params.name !== undefined) updates.name = params.name;

  const [row] = (await db
    .update(schema.agents)
    .set(updates)
    .where(eq(schema.agents.id, agentId))
    .returning()) as Array<typeof schema.agents.$inferSelect>;
  if (!row) return null;
  return rowToAgent(row);
}

export async function deleteAgent(db: Db, agentId: string) {
  const existing = await getAgent(db, agentId);
  if (!existing) return false;
  if (!agentIsRunnable(existing.botConfig)) return false;
  await db.delete(schema.agents).where(eq(schema.agents.id, agentId));
  return true;
}

// ── Agent task queries ──────────────────────────────────

export async function getTaskById(db: Db, taskId: string) {
  const [task] = await db
    .select()
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, taskId));
  return task ?? null;
}

export async function listTasksForCard(
  db: Db,
  taskId: string,
  status?: string,
) {
  const rows = await db
    .select()
    .from(schema.agentTasks)
    .where(
      status
        ? and(
            eq(schema.agentTasks.taskId, taskId),
            eq(schema.agentTasks.status, status),
          )
        : eq(schema.agentTasks.taskId, taskId),
    );
  return rows;
}

export async function listTasksForAgent(
  db: Db,
  agentId: string,
  options: { status?: string; limit?: number; offset?: number } = {},
) {
  const { status, limit = 20, offset = 0 } = options;
  const conditions = [eq(schema.agentTasks.agentId, agentId)];
  if (status) conditions.push(eq(schema.agentTasks.status, status));

  return db
    .select({
      id: schema.agentTasks.id,
      agentId: schema.agentTasks.agentId,
      taskId: schema.agentTasks.taskId,
      kind: schema.agentTasks.kind,
      triggerCommentId: schema.agentTasks.triggerCommentId,
      status: schema.agentTasks.status,
      summary: schema.agentTasks.summary,
      error: schema.agentTasks.error,
      startedAt: schema.agentTasks.startedAt,
      completedAt: schema.agentTasks.completedAt,
      totalInputTokens: schema.agentTasks.totalInputTokens,
      totalOutputTokens: schema.agentTasks.totalOutputTokens,
      totalCacheReadTokens: schema.agentTasks.totalCacheReadTokens,
      totalCost: schema.agentTasks.totalCost,
      turnCount: schema.agentTasks.turnCount,
      modelId: schema.agentTasks.modelId,
      contextWindow: schema.agentTasks.contextWindow,
      resumeFromTaskId: schema.agentTasks.resumeFromTaskId,
      createdAt: schema.agentTasks.createdAt,
      taskTitle: schema.tasks.title,
    })
    .from(schema.agentTasks)
    .leftJoin(schema.tasks, eq(schema.agentTasks.taskId, schema.tasks.id))
    .where(and(...conditions))
    .orderBy(
      desc(
        sql`coalesce(${schema.agentTasks.completedAt}, ${schema.agentTasks.startedAt}, ${schema.agentTasks.createdAt})`,
      ),
      desc(schema.agentTasks.createdAt),
    )
    .limit(limit)
    .offset(offset);
}

export async function countTasksForAgent(
  db: Db,
  agentId: string,
  status?: string,
) {
  const conditions = [eq(schema.agentTasks.agentId, agentId)];
  if (status) conditions.push(eq(schema.agentTasks.status, status));

  const [row] = await db
    .select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.agentTasks)
    .where(and(...conditions));
  return row?.total ?? 0;
}

export async function listTasksForAgentIds(
  db: Db,
  agentIds: string[],
  status?: string | string[],
) {
  if (agentIds.length === 0) return [];
  const statusFilter = Array.isArray(status)
    ? inArray(schema.agentTasks.status, status)
    : status
      ? eq(schema.agentTasks.status, status)
      : undefined;
  return db
    .select()
    .from(schema.agentTasks)
    .where(
      statusFilter
        ? and(inArray(schema.agentTasks.agentId, agentIds), statusFilter)
        : inArray(schema.agentTasks.agentId, agentIds),
    );
}

export async function getAgentCards(db: Db, agentId: string) {
  return db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      status: schema.tasks.status,
      projectId: schema.tasks.projectId,
    })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.assigneeId, agentId)));
}

/**
 * Legacy wrapper: agents are public, so this checks that the id refers
 * to an agent in this user's DB. The server version delegated to
 * isAgentOnProject which itself ignored the projectId — per-user-D1
 * means the same: ownership is implicit. Kept for API parity.
 */
export async function isAgentInProject(
  db: Db,
  agentId: string,
  _projectId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.id, agentId))
    .limit(1);
  return !!row;
}

export async function forceFailTask(db: Db, taskId: string) {
  const { failAgentTask } = await import("./agent-task");
  await failAgentTask(db, taskId, "Stopped by user");
}

export async function persistTaskUsage(
  db: Db,
  taskId: string,
  usage: {
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCacheReadTokens: number;
    totalCost: number;
    turnCount: number;
    modelId: string;
    contextWindow: number;
  },
) {
  await db
    .update(schema.agentTasks)
    .set({
      totalInputTokens: usage.totalInputTokens,
      totalOutputTokens: usage.totalOutputTokens,
      totalCacheReadTokens: usage.totalCacheReadTokens,
      totalCost: usage.totalCost,
      turnCount: usage.turnCount,
      modelId: usage.modelId,
      contextWindow: usage.contextWindow,
    })
    .where(eq(schema.agentTasks.id, taskId));
}

/**
 * Whether at least one agent exists with the given persona key. Used by
 * the auth.user.create hook to avoid auto-creating duplicate Liaoran
 * agents when multiple users land on the database (e.g. the bootstrap
 * admin plus the actual login user — both fire the create hook).
 */
export async function hasAgentWithPersona(
  db: Db,
  persona: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(like(schema.agents.botConfig, `%"persona":"${persona}"%`))
    .limit(1);
  return !!row;
}

export async function listAccessibleAgentIds(
  db: Db,
  _userId: string,
): Promise<string[]> {
  // Per-user-D1: every agent in this DB is owned by the human user.
  // Project membership doesn't gate visibility — agents are teammates,
  // not project resources.
  const rows = await db.select({ id: schema.agents.id }).from(schema.agents);
  return rows.map((r: { id: string }) => r.id);
}
