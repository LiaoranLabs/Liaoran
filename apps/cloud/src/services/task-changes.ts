/**
 * Incremental task-change feed for agent runs (the `task_changes` tool).
 *
 * All oplog/cursor mechanics live inside the sync module and run in
 * the UserData DO (sync/agent-cursor.ts, reached through the
 * `agentSyncCursor` channel — one RPC per call). This service only
 * shapes the DO's answer into the model-facing TaskChangesResult and
 * owns the commit call sites' entry point.
 *
 * Commit protocol: reading NEVER advances the committed cursor; a
 * run's clean settle promotes the pending mark (commitAgentSyncCursor,
 * called from agent-task's terminal/turn-settle side effects), so a
 * failed run re-delivers the same window. A cursor is disposable
 * derived state — losing it costs one `reset` re-anchor, never data.
 */

import { eq } from "drizzle-orm";
import type { CanonicalEntityChange } from "@liaoran/shared";
import type {
  TaskChangeItem,
  TaskChangesResult,
} from "@liaoran/shared/agent/tool-results";
import * as schema from "../db/user/schema";
import { errorMessage, log } from "../lib/log";
import { runAgentSyncCursorOp, type UserDb } from "../lib/user-db";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

/** Project one canonical oplog change into the compact shape the model
 * reads. Rows arrive schema-validated from the sync module, so this is
 * a straight field pick; non-task entities are ignored defensively. */
export function projectTaskChange(
  change: CanonicalEntityChange,
): TaskChangeItem | null {
  if (change.entity !== "tasks") return null;
  if (change.op === "delete") {
    const id = change.key[0];
    return id ? { id, deleted: true } : null;
  }
  const row = change.row;
  const item: TaskChangeItem = {
    id: row.id,
    title: row.title,
    status: row.status,
    projectId: row.projectId ?? null,
    priority: row.priority ?? null,
    dueDate: row.dueDate ?? null,
    assigneeId: row.assigneeId ?? null,
    blockerReason: row.blockerReason ?? null,
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
  };
  if (row.deletedAt != null) item.deleted = true;
  return item;
}

export interface ReadTaskChangesParams {
  agentId: string;
  agentTaskId: string;
  limit?: number;
}

export async function readTaskChangesForAgent(
  db: UserDb,
  params: ReadTaskChangesParams,
): Promise<TaskChangesResult> {
  const limit = Math.min(params.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const result = await runAgentSyncCursorOp(db, {
    kind: "read_changes",
    agentId: params.agentId,
    agentTaskId: params.agentTaskId,
    limit,
  });
  if (result.kind !== "changes") {
    throw new Error("agentSyncCursor returned a mismatched op result");
  }

  const changes: TaskChangeItem[] = [];
  for (const op of result.ops) {
    const item = projectTaskChange(op);
    if (item) changes.push(item);
  }

  const note = result.reset
    ? "Incremental history is unavailable (first use, or the sync history was reset). Review the list with tasks_list if you need the current state; incremental tracking starts once this run finishes cleanly (run completion, or the end of this turn in a chat)."
    : result.truncated
      ? `Capped at ${limit} changes; the rest are re-delivered on your next run after this one completes.`
      : changes.length === 0
        ? "No human-side task changes since your last completed run."
        : "Rows show current state, not diffs — read a task with task_view if you need detail. The cursor advances when this run finishes cleanly (run completion, or the end of this turn in a chat).";

  return {
    kind: "task_changes",
    reset: result.reset,
    resetReason: result.resetReason,
    sinceSeq: result.sinceSeq,
    head: result.head,
    totalChangedOps: result.totalChangedOps,
    agentTouchedSkipped: Math.max(0, result.totalChangedOps - changes.length),
    changes,
    truncated: result.truncated,
    note,
  };
}

/** Human-side task ops since the agent's committed cursor, or null when
 * no usable cursor exists — used for the best-effort dispatch-brief
 * hint, never for correctness. One DO round trip. */
export async function countHumanTaskChangesSinceCursor(
  db: UserDb,
  agentId: string,
): Promise<number | null> {
  const result = await runAgentSyncCursorOp(db, {
    kind: "count_changes",
    agentId,
  });
  return result.kind === "count" ? result.count : null;
}

/**
 * Promote the pending mark to the committed cursor after a run settled
 * cleanly (completed, or a chat/question turn that ended without
 * error). Validation — pending belongs to this run, cursor never
 * rewinds within a generation — happens atomically inside the DO.
 * Best-effort by contract: failures are logged and swallowed; a lost
 * commit only re-delivers the same window next time.
 */
export async function commitAgentSyncCursor(
  db: UserDb,
  params: { agentTaskId: string; agentId?: string | null },
): Promise<void> {
  try {
    let agentId = params.agentId ?? null;
    if (!agentId) {
      const [run] = await db
        .select({ agentId: schema.agentTasks.agentId })
        .from(schema.agentTasks)
        .where(eq(schema.agentTasks.id, params.agentTaskId))
        .limit(1);
      agentId = run?.agentId ?? null;
    }
    if (!agentId) return;
    await runAgentSyncCursorOp(db, {
      kind: "commit",
      agentId,
      agentTaskId: params.agentTaskId,
    });
  } catch (error) {
    log.warn("task-changes", "cursor commit failed", {
      agentTaskId: params.agentTaskId,
      error: errorMessage(error),
    });
  }
}
