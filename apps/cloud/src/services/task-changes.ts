import type { CanonicalEntityChange } from "@liaoran/shared";
import type {
  TaskChangeItem,
  TaskChangesResult,
} from "@liaoran/shared/agent/tool-results";
import { eq } from "drizzle-orm";
import { runTenantTransaction, type TenantDb } from "../db";
import * as schema from "../db/schema/tenant";
import { errorMessage, log } from "../lib/log";
import {
  commitAgentTaskCursor,
  countAgentTaskChanges,
  readAgentTaskChanges,
} from "../sync/agent-cursor";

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
  db: TenantDb,
  params: ReadTaskChangesParams,
): Promise<TaskChangesResult> {
  const limit = Math.min(params.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const result = await runTenantTransaction(db, (sql) =>
    readAgentTaskChanges(sql, {
      agentId: params.agentId,
      agentTaskId: params.agentTaskId,
      limit,
    }),
  );

  const changes: TaskChangeItem[] = [];
  for (const op of result.ops) {
    const item = projectTaskChange(op);
    if (item) changes.push(item);
  }

  let note: string;
  if (result.reset) {
    note =
      "Incremental history is unavailable (first use, or the sync history was reset). Review the list with tasks_list if you need the current state; incremental tracking starts once this run finishes cleanly (run completion, or the end of this turn in a chat).";
  } else if (result.truncated) {
    note = `Capped at ${limit} changes; the rest are re-delivered on your next run after this one completes.`;
  } else if (changes.length === 0) {
    note = "No human-side task changes since your last completed run.";
  } else {
    note =
      "Rows show current state, not diffs — read a task with task_view if you need detail. The cursor advances when this run finishes cleanly (run completion, or the end of this turn in a chat).";
  }

  return {
    kind: "task_changes",
    reset: result.reset,
    resetReason: result.resetReason,
    sinceSeq: result.sinceSeq,
    head: result.head,
    totalChangedOps: result.totalChangedOps,
    agentTouchedSkipped: result.skippedAgentOps,
    changes,
    truncated: result.truncated,
    note,
  };
}

export async function countHumanTaskChangesSinceCursor(
  db: TenantDb,
  agentId: string,
): Promise<number | null> {
  return runTenantTransaction(db, (sql) => countAgentTaskChanges(sql, agentId));
}

export async function commitAgentSyncCursor(
  db: TenantDb,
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
    await runTenantTransaction(db, (sql) =>
      commitAgentTaskCursor(sql, { agentId, agentTaskId: params.agentTaskId }),
    );
  } catch (error) {
    log.warn("task-changes", "cursor commit failed", {
      agentTaskId: params.agentTaskId,
      error: errorMessage(error),
    });
  }
}
