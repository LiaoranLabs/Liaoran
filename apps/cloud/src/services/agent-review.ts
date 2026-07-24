/**
 * Agent-review service — DB-side helpers for the to-review counter and
 * the "I read this" stamp on tasks. The bell list and per-run
 * dismissals live in services/notification.ts (kind = 'agent_run').
 */

import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";

import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

export async function countUnreviewedTasks(db: Db): Promise<number> {
  const rows = (await db
    .select({ count: sql<number>`count(*)`.as("count") })
    .from(schema.tasks)
    .where(
      and(
        sql`${schema.tasks.agentLastRunId} IS NOT NULL`,
        or(
          isNull(schema.tasks.agentReviewedAt),
          gt(schema.tasks.agentLastTouchedAt, schema.tasks.agentReviewedAt),
        ),
        isNull(schema.tasks.deletedAt),
      ),
    )) as Array<{ count: number }>;
  return Number(rows[0]?.count ?? 0) || 0;
}

export async function ackAgentReview(
  db: Db,
  taskId: string,
): Promise<typeof schema.tasks.$inferSelect | null> {
  // Short-circuit: every terminal/task-detail mount fires this even
  // for already-reviewed rows. Skip the write (and the WS task.updated
  // broadcast cascade) when the row isn't actually pending review.
  // Must match the ISO format used when agentLastTouchedAt is stamped
  // (lib/agent-tools/task-update.ts). Mismatched formats break both the
  // SQL-side gt() comparison (text sort: space < 'T') and the client's
  // Date(...) comparison (TZ-naive string parses as local time).
  const [existing] = await db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);
  if (!existing) return null;
  if (!existing.agentLastRunId) return existing;
  if (
    existing.agentReviewedAt &&
    existing.agentLastTouchedAt &&
    existing.agentReviewedAt >= existing.agentLastTouchedAt
  ) {
    return existing;
  }
  const [row] = await runEntityWrite(db, {
    entity: "tasks",
    statement: db
      .update(schema.tasks)
      .set({ agentReviewedAt: new Date().toISOString() })
      .where(eq(schema.tasks.id, taskId))
      .returning(),
  });
  return row ?? null;
}
