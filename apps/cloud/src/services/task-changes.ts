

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
