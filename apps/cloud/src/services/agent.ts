import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as schema from "../db/schema/tenant";
import { DEFAULT_PERSONAS } from "../lib/personas";

import type { TenantDb as Db } from "../db";

const isoNow = () => new Date().toISOString();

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
    if (!parsed || typeof parsed !== "object") return null;

    const {
      provider: _provider,
      model: _model,
      ollamaBaseUrl: _ollamaBaseUrl,
      ...config
    } = parsed as BotConfig;
    return config;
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
  if (!isSystemDefaultPersonaKey(persona)) return config;
  const preset = (
    DEFAULT_PERSONAS as Record<string, (typeof DEFAULT_PERSONAS)["liaoran"]>
  )[persona];
  if (!preset) return config;
  return {
    ...config,
    persona,
    systemPrompt: preset.systemPrompt,
    tools: [...preset.tools],
  };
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

export function agentIsRunnable(botConfig: unknown): boolean {
  return botConfig != null;
}

export interface ListAgentsFilters {
  persona?: string;
  includeHumans?: boolean;
}

export async function listAgents(db: Db, filters: ListAgentsFilters = {}) {
  let rows = (await db.select().from(schema.agents)) as Array<
    typeof schema.agents.$inferSelect
  >;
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
}

export async function upsertHumanAgent(
  db: Db,
  params: UpsertHumanAgentParams,
): Promise<void> {
  const now = isoNow();
  await db.sqlTransaction((sql) => sql.exec(
    `INSERT INTO agents (id, name, avatar_url, bot_config, created_at, updated_at)
     SELECT u.id, coalesce(nullif(btrim(u.name), ''), 'User'), NULL, NULL, $2, $2
     FROM "user" u WHERE u.id = $1 AND u.kind = 'person'
       AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL
     ON CONFLICT (tenant_key, id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
     WHERE agents.bot_config IS NULL`,
    params.id, now,
  ));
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
  id?: string;
  name: string;
  persona: string;
  systemPrompt: string;
  tools: string[];
}

export async function createAgent(db: Db, params: CreateAgentParams) {
  const id = params.id ?? crypto.randomUUID();

  const rawConfig: BotConfig = {
    persona: params.persona,
    systemPrompt: params.systemPrompt,
    tools: params.tools,
  };
  const normalizedConfig =
    normalizeDefaultPersonaBotConfig(rawConfig) ?? rawConfig;
  const botConfig = JSON.stringify(normalizedConfig);

  const insert = db.insert(schema.agents).values({
    id,
    name: params.name,
    avatarUrl: null,
    botConfig,
  });
  const [inserted] = (
    params.id
      ? await insert
          .onConflictDoNothing({
            target: [schema.agents.tenantKey, schema.agents.id],
          })
          .returning()
      : await insert.returning()
  ) as Array<typeof schema.agents.$inferSelect>;

  const agent = inserted ? rowToAgent(inserted) : await getAgent(db, id);
  if (!agent) {
    throw new Error(`Agent ${id} was not available after creation`);
  }

  return agent;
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
      and(
        eq(schema.agentTasks.taskId, taskId),
        isNull(schema.agentTasks.deletedAt),
        status ? eq(schema.agentTasks.status, status) : undefined,
      ),
    )
    .orderBy(
      sql`CASE WHEN ${schema.agentTasks.status} = 'discussion' THEN 0 ELSE 1 END`,
      desc(
        sql`coalesce(${schema.agentTasks.startedAt}, ${schema.agentTasks.createdAt})`,
      ),
      desc(schema.agentTasks.createdAt),
    );
  return rows;
}

export async function listTasksForAgent(
  db: Db,
  agentId: string,
  options: { status?: string; limit?: number; offset?: number } = {},
) {
  const { status, limit = 20, offset = 0 } = options;
  const conditions = [
    eq(schema.agentTasks.agentId, agentId),
    isNull(schema.agentTasks.deletedAt),
  ];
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
      sql`CASE WHEN ${schema.agentTasks.status} = 'discussion' THEN 0 ELSE 1 END`,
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
  const conditions = [
    eq(schema.agentTasks.agentId, agentId),
    isNull(schema.agentTasks.deletedAt),
  ];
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
      and(
        inArray(schema.agentTasks.agentId, agentIds),
        isNull(schema.agentTasks.deletedAt),
        statusFilter,
      ),
    )

    .orderBy(
      sql`CASE WHEN ${schema.agentTasks.status} = 'discussion' THEN 0 ELSE 1 END`,
      desc(schema.agentTasks.createdAt),
    );
}

export async function listAccessibleAgentIds(
  db: Db,
  _userId: string,
): Promise<string[]> {
  const rows = await db.select({ id: schema.agents.id }).from(schema.agents);
  return rows.map((r: { id: string }) => r.id);
}
