/**
 * Clarify service — DB-side helpers for the inbox/review headers,
 * the per-task run history panel, the to-review counter, and the
 * "I read this" stamp on tasks. The bell list and per-run dismissals
 * now live in services/notification.ts (kind = 'clarify').
 */

import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { ClarifySummary } from "@liaoran/shared";
import * as schema from "../db/user/schema";

import type { UserDb as Db } from "../lib/user-db";

function parseClarifySummary(raw: string | null): ClarifySummary | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ClarifySummary;
    if (!parsed || !Array.isArray(parsed.touchedTasks)) return null;
    return parsed;
  } catch {
    return null;
  }
}

// Wire-format wrapper for a single Clarify (gtd-* agent_task) returned
// to the inbox/review header. Mirrors shared's `Clarify` schema with
// looser status/kind typing for service-internal flexibility.
export interface ClarifyView {
  id: string;
  agentId: string;
  agentName: string;
  kind: string;
  targetTaskId: string | null;
  status: string;
  clarifySummary: ClarifySummary | null;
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
        eq(schema.tasks.clarifyLastRunId, runId),
        or(
          isNull(schema.tasks.clarifyReviewedAt),
          gt(schema.tasks.clarifyLastTouchedAt, schema.tasks.clarifyReviewedAt),
        ),
      ),
    )) as Array<{ count: number }>;
  return Number(rows[0]?.count ?? 0) || 0;
}

export async function getLastClarifyByKind(
  db: Db,
  kind: string,
  agentId?: string,
): Promise<ClarifyView | null> {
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
    clarifySummary: parseClarifySummary(run.clarifySummary),
    unreviewedCount: unreviewed,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    createdAt: run.createdAt,
  };
}

export async function listClarifyHistoryForTask(db: Db, taskId: string) {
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

export async function countUnreviewedTasks(db: Db): Promise<number> {
  const rows = (await db
    .select({ count: sql<number>`count(*)`.as("count") })
    .from(schema.tasks)
    .where(
      and(
        sql`${schema.tasks.clarifyLastRunId} IS NOT NULL`,
        or(
          isNull(schema.tasks.clarifyReviewedAt),
          gt(schema.tasks.clarifyLastTouchedAt, schema.tasks.clarifyReviewedAt),
        ),
        isNull(schema.tasks.deletedAt),
      ),
    )) as Array<{ count: number }>;
  return Number(rows[0]?.count ?? 0) || 0;
}

export async function ackClarifyReview(
  db: Db,
  taskId: string,
): Promise<typeof schema.tasks.$inferSelect | null> {
  // Short-circuit: every terminal/task-detail mount fires this even
  // for already-reviewed rows. Skip the write (and the WS task.updated
  // broadcast cascade) when the row isn't actually pending review.
  // Must match the ISO format used when clarifyLastTouchedAt is stamped
  // (lib/agent-tools/task-update.ts). Mismatched formats break both the
  // SQL-side gt() comparison (text sort: space < 'T') and the client's
  // Date(...) comparison (TZ-naive string parses as local time).
  const [existing] = await db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);
  if (!existing) return null;
  if (!existing.clarifyLastRunId) return existing;
  if (
    existing.clarifyReviewedAt &&
    existing.clarifyLastTouchedAt &&
    existing.clarifyReviewedAt >= existing.clarifyLastTouchedAt
  ) {
    return existing;
  }
  const [row] = await db
    .update(schema.tasks)
    .set({ clarifyReviewedAt: new Date().toISOString() })
    .where(eq(schema.tasks.id, taskId))
    .returning();
  return row ?? null;
}
