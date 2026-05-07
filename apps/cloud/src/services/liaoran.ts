/**
 * Liaoran service — DB operations for Liaoran-run dismissals, the
 * to-review counter, and per-kind run summaries.
 *
 * Cloud rebuild port of the gtd-* helpers from
 * apps/server/src/services/agent-task.ts. Tasks-table mutations from
 * the legacy version (the broadcast inside ackLiaoranReview) are
 * dropped — apps/cloud's `broadcastToUser` is wired at the route
 * layer, not inside the service.
 */

import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

interface ParsedLiaoranSummary {
  touchedTasks: Array<{
    taskId: string;
    fields: string[];
    assigneeChanged?: boolean;
    assignedTo?: string | null;
  }>;
  comments: Array<{ taskId: string; preview: string }>;
  completedAt: string;
}

function parseLiaoranSummary(raw: string | null): ParsedLiaoranSummary | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ParsedLiaoranSummary;
    if (!parsed || !Array.isArray(parsed.touchedTasks)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface LiaoranRunSummary {
  id: string;
  agentId: string;
  agentName: string;
  kind: string;
  targetTaskId: string | null;
  status: string;
  liaoranSummary: ParsedLiaoranSummary | null;
  unreviewedCount: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

async function resolveAgentNames(
  db: Db,
  agentIds: string[],
): Promise<Map<string, string>> {
  if (agentIds.length === 0) return new Map();
  const rows = (await db
    .select({ id: schema.agents.id, name: schema.agents.name })
    .from(schema.agents)
    .where(inArray(schema.agents.id, agentIds))) as Array<{
    id: string;
    name: string;
  }>;
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function countUnreviewedForRun(db: Db, runId: string): Promise<number> {
  const rows = (await db
    .select({ count: sql<number>`count(*)`.as("count") })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.liaoranLastRunId, runId),
        or(
          isNull(schema.tasks.liaoranReviewedAt),
          gt(schema.tasks.liaoranLastTouchedAt, schema.tasks.liaoranReviewedAt),
        ),
      ),
    )) as Array<{ count: number }>;
  return Number(rows[0]?.count ?? 0) || 0;
}

export async function getLastLiaoranRunByKind(
  db: Db,
  kind: string,
  agentId?: string,
): Promise<LiaoranRunSummary | null> {
  const rows = (await db
    .select()
    .from(schema.agentTasks)
    .where(
      agentId
        ? and(
            eq(schema.agentTasks.kind, kind),
            eq(schema.agentTasks.agentId, agentId),
          )
        : eq(schema.agentTasks.kind, kind),
    )
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(1)) as Array<typeof schema.agentTasks.$inferSelect>;
  const run = rows[0];
  if (!run) return null;

  const names = await resolveAgentNames(db, [run.agentId]);
  const unreviewed = await countUnreviewedForRun(db, run.id);

  return {
    id: run.id,
    agentId: run.agentId,
    agentName: names.get(run.agentId) ?? "Liaoran",
    kind: run.kind,
    targetTaskId: run.taskId ?? null,
    status: run.status,
    liaoranSummary: parseLiaoranSummary(run.liaoranSummary),
    unreviewedCount: unreviewed,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    createdAt: run.createdAt,
  };
}

export async function listLiaoranRunsForUser(
  db: Db,
  userId: string,
  options: { limit?: number } = {},
): Promise<LiaoranRunSummary[]> {
  const limit = options.limit ?? 50;

  const dismissed = (await db
    .select({ runId: schema.liaoranRunDismissals.runId })
    .from(schema.liaoranRunDismissals)
    .where(eq(schema.liaoranRunDismissals.userId, userId))) as Array<{
    runId: string;
  }>;
  const dismissedSet = new Set(dismissed.map((d) => d.runId));

  const allRuns = (await db
    .select()
    .from(schema.agentTasks)
    .where(sql`${schema.agentTasks.kind} LIKE 'gtd-%'`)
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(Math.max(limit, 1) * 2)) as Array<
    typeof schema.agentTasks.$inferSelect
  >;

  const filtered = allRuns
    .filter((r) => !dismissedSet.has(r.id))
    .slice(0, limit);

  const agentIds = Array.from(new Set(filtered.map((r) => r.agentId)));
  const names = await resolveAgentNames(db, agentIds);

  const runIds = filtered.map((r) => r.id);
  const countByRunId = new Map<string, number>();
  if (runIds.length > 0) {
    const counts = (await db
      .select({
        runId: schema.tasks.liaoranLastRunId,
        count: sql<number>`count(*)`.as("count"),
      })
      .from(schema.tasks)
      .where(
        and(
          inArray(schema.tasks.liaoranLastRunId, runIds),
          or(
            isNull(schema.tasks.liaoranReviewedAt),
            gt(
              schema.tasks.liaoranLastTouchedAt,
              schema.tasks.liaoranReviewedAt,
            ),
          ),
        ),
      )
      .groupBy(schema.tasks.liaoranLastRunId)) as Array<{
      runId: string | null;
      count: number;
    }>;
    for (const row of counts) {
      if (row.runId) countByRunId.set(row.runId, Number(row.count) || 0);
    }
  }

  return filtered.map((r) => ({
    id: r.id,
    agentId: r.agentId,
    agentName: names.get(r.agentId) ?? "Liaoran",
    kind: r.kind,
    targetTaskId: r.taskId ?? null,
    status: r.status,
    liaoranSummary: parseLiaoranSummary(r.liaoranSummary),
    unreviewedCount: countByRunId.get(r.id) ?? 0,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    createdAt: r.createdAt,
  }));
}

export async function listLiaoranRunsForTask(db: Db, taskId: string) {
  return await db
    .select({
      id: schema.agentTasks.id,
      agentId: schema.agentTasks.agentId,
      taskId: schema.agentTasks.taskId,
      triggerCommentId: schema.agentTasks.triggerCommentId,
      status: schema.agentTasks.status,
      summary: schema.agentTasks.summary,
      error: schema.agentTasks.error,
      startedAt: schema.agentTasks.startedAt,
      completedAt: schema.agentTasks.completedAt,
      createdAt: schema.agentTasks.createdAt,
      targetTaskTitle: schema.tasks.title,
    })
    .from(schema.agentTasks)
    .leftJoin(schema.tasks, eq(schema.agentTasks.taskId, schema.tasks.id))
    .where(
      and(
        eq(schema.agentTasks.taskId, taskId),
        eq(schema.agentTasks.kind, "gtd-task-triage"),
      ),
    )
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(20);
}

export async function dismissLiaoranRun(
  db: Db,
  userId: string,
  runId: string,
): Promise<void> {
  await db
    .insert(schema.liaoranRunDismissals)
    .values({ userId, runId })
    .onConflictDoNothing();
}

export async function dismissAllLiaoranRunsForUser(
  db: Db,
  userId: string,
): Promise<number> {
  const runs = (await db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .where(sql`${schema.agentTasks.kind} LIKE 'gtd-%'`)) as Array<{
    id: string;
  }>;
  if (runs.length === 0) return 0;
  for (const run of runs) {
    await db
      .insert(schema.liaoranRunDismissals)
      .values({ userId, runId: run.id })
      .onConflictDoNothing();
  }
  return runs.length;
}

export async function countUnreviewedTasks(db: Db): Promise<number> {
  const rows = (await db
    .select({ count: sql<number>`count(*)`.as("count") })
    .from(schema.tasks)
    .where(
      and(
        sql`${schema.tasks.liaoranLastRunId} IS NOT NULL`,
        or(
          isNull(schema.tasks.liaoranReviewedAt),
          gt(schema.tasks.liaoranLastTouchedAt, schema.tasks.liaoranReviewedAt),
        ),
        isNull(schema.tasks.deletedAt),
      ),
    )) as Array<{ count: number }>;
  return Number(rows[0]?.count ?? 0) || 0;
}

export async function ackLiaoranReview(
  db: Db,
  taskId: string,
): Promise<typeof schema.tasks.$inferSelect | null> {
  // Must match the ISO format used when liaoranLastTouchedAt is stamped
  // (lib/agent-tools/task-update.ts). Mismatched formats break both the
  // SQL-side gt() comparison (text sort: space < 'T') and the client's
  // Date(...) comparison (TZ-naive string parses as local time).
  const [row] = await db
    .update(schema.tasks)
    .set({ liaoranReviewedAt: new Date().toISOString() })
    .where(eq(schema.tasks.id, taskId))
    .returning();
  return row ?? null;
}
