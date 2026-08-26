

import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";

import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

export async function ackAgentReview(
  db: Db,
  taskId: string,
): Promise<typeof schema.tasks.$inferSelect | null> {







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
