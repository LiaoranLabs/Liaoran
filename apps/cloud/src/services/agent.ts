/**
 * Agent service — DB operations for agents in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/agent.ts. The legacy
 * version stored agents as users rows with isBot=1; the cloud rebuild
 * moves them into a dedicated `agents` table per the Phase 5 plan.
 *
 * Out of scope for this pass (defer to run-trigger plumbing):
 *   - installDefaultSkills filesystem hook
 *   - listAccessibleAgentIds (per-user D1 = user owns every agent here)
 *   - persistTaskUsage / forceFailTask / hasAgentWithPersona
 */

import { eq } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

export interface BotConfig {
  persona?: string;
  systemPrompt?: string;
  tools?: string[];
  provider?: string;
  model?: string;
  ollamaBaseUrl?: string;
  thinkingLevel?: string;
}

function parseBotConfig(raw: string | null): BotConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed as BotConfig;
    return null;
  } catch {
    return null;
  }
}

function rowToAgent(row: typeof schema.agents.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatarUrl,
    botConfig: parseBotConfig(row.botConfig),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface ListAgentsFilters {
  persona?: string;
}

export async function listAgents(db: Db, filters: ListAgentsFilters = {}) {
  let rows = (await db
    .select()
    .from(schema.agents)) as Array<typeof schema.agents.$inferSelect>;
  if (filters.persona) {
    rows = rows.filter((r) => {
      const cfg = parseBotConfig(r.botConfig);
      return cfg?.persona === filters.persona;
    });
  }
  return rows.map(rowToAgent);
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

export interface CreateAgentParams {
  name: string;
  persona: string;
  systemPrompt: string;
  tools: string[];
  provider?: string;
  model?: string;
  ollamaBaseUrl?: string;
  thinkingLevel?: string;
}

export async function createAgent(db: Db, params: CreateAgentParams) {
  const id = crypto.randomUUID();
  const nameSlug = params.name
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
  const email = `${nameSlug}-${id.slice(0, 8)}@bot.liaoran.local`;

  const botConfig: BotConfig = {
    persona: params.persona,
    systemPrompt: params.systemPrompt,
    tools: params.tools,
    ...(params.provider ? { provider: params.provider } : {}),
    ...(params.model ? { model: params.model } : {}),
    ...(params.ollamaBaseUrl ? { ollamaBaseUrl: params.ollamaBaseUrl } : {}),
    ...(params.thinkingLevel ? { thinkingLevel: params.thinkingLevel } : {}),
  };

  const [row] = await db
    .insert(schema.agents)
    .values({
      id,
      name: params.name,
      email,
      avatarUrl: null,
      botConfig: JSON.stringify(botConfig),
    })
    .returning();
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
  id: string,
  params: UpdateAgentParams,
) {
  const existing = await getAgent(db, id);
  if (!existing) return null;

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

  const updates: Record<string, unknown> = {
    botConfig: JSON.stringify(mergedConfig),
    updatedAt: sqliteNow(),
  };
  if (params.name !== undefined) updates.name = params.name;

  const [row] = await db
    .update(schema.agents)
    .set(updates)
    .where(eq(schema.agents.id, id))
    .returning();
  if (!row) return null;
  return rowToAgent(row);
}

export async function deleteAgent(db: Db, id: string) {
  const existing = await getAgent(db, id);
  if (!existing) return false;
  await db.delete(schema.agents).where(eq(schema.agents.id, id));
  return true;
}
