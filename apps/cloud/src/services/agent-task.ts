/**
 * Agent task service — DB operations for agent_tasks lifecycle.
 *
 * Cloud rebuild port of apps/server/src/services/agent-task.ts. Stage
 * 1 scope: just enough to support 2e's run lifecycle. Per-user D1 model
 * means every row in this DB is owned by the user, so the kind-aware
 * eligibility SQL from apps/server collapses to a simpler oldest-pending
 * claim. Add the full kind-eligibility logic when 2e wires real workflows.
 */

import { eq, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

export interface CreateAgentTaskParams {
  agentId: string;
  taskId?: string | null;
  kind?: string;
  triggerCommentId?: string | null;
  resumeFromTaskId?: string | null;
}

export async function createAgentTask(db: Db, params: CreateAgentTaskParams) {
  const [row] = await db
    .insert(schema.agentTasks)
    .values({
      agentId: params.agentId,
      taskId: params.taskId ?? null,
      kind: params.kind ?? "execution",
      triggerCommentId: params.triggerCommentId ?? null,
      resumeFromTaskId: params.resumeFromTaskId ?? null,
    })
    .returning();
  return row;
}

export async function getAgentTask(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, id))
    .limit(1);
  return row ?? null;
}

/**
 * Atomically claim the oldest pending agent_task. Per-user DB means
 * the user owns everything in this DB; no cross-tenant race.
 */
export async function claimNextPendingTask(db: Db) {
  const [claimed] = await db
    .update(schema.agentTasks)
    .set({ status: "running", startedAt: sqliteNow() })
    .where(
      sql`${schema.agentTasks.id} = (
        SELECT id FROM agent_tasks WHERE status = 'pending'
        ORDER BY created_at ASC LIMIT 1
      )`,
    )
    .returning();
  return claimed ?? null;
}

export interface CompleteAgentTaskResult {
  summary?: string;
  logs?: unknown;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalCacheReadTokens?: number;
  totalCost?: number;
  turnCount?: number;
  modelId?: string;
}

export async function completeAgentTask(
  db: Db,
  id: string,
  result?: CompleteAgentTaskResult,
) {
  await db
    .update(schema.agentTasks)
    .set({
      status: "completed",
      completedAt: sqliteNow(),
      summary: result?.summary ?? null,
      logs: result?.logs == null ? null : JSON.stringify(result.logs),
      totalInputTokens: result?.totalInputTokens ?? 0,
      totalOutputTokens: result?.totalOutputTokens ?? 0,
      totalCacheReadTokens: result?.totalCacheReadTokens ?? 0,
      totalCost: result?.totalCost ?? 0,
      turnCount: result?.turnCount ?? 0,
      modelId: result?.modelId ?? null,
    })
    .where(eq(schema.agentTasks.id, id));
}

export async function failAgentTask(db: Db, id: string, error: string) {
  await db
    .update(schema.agentTasks)
    .set({
      status: "failed",
      error,
      completedAt: sqliteNow(),
    })
    .where(eq(schema.agentTasks.id, id));
}

/** Reset an interrupted "running" task back to pending — used by the
 *  startup-recovery path apps/server calls resetStaleTasks. */
export async function releaseTask(db: Db, id: string) {
  await db
    .update(schema.agentTasks)
    .set({ status: "pending", startedAt: null })
    .where(eq(schema.agentTasks.id, id));
}

export interface ListAgentTasksFilters {
  agentId?: string;
  taskId?: string;
  status?: string;
}

export async function listAgentTasks(
  db: Db,
  filters: ListAgentTasksFilters = {},
) {
  let rows = await db.select().from(schema.agentTasks);
  if (filters.agentId) {
    rows = rows.filter(
      (r: typeof schema.agentTasks.$inferSelect) =>
        r.agentId === filters.agentId,
    );
  }
  if (filters.taskId) {
    rows = rows.filter(
      (r: typeof schema.agentTasks.$inferSelect) => r.taskId === filters.taskId,
    );
  }
  if (filters.status) {
    rows = rows.filter(
      (r: typeof schema.agentTasks.$inferSelect) => r.status === filters.status,
    );
  }
  return rows;
}
