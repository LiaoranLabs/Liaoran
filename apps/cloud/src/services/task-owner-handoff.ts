import { ACTIVE_AGENT_TASK_STATUSES } from "@liaoran/shared";
import type { TenantDb } from "../db";
import type { PostgresSql } from "../db/postgres";

export const TASK_OWNER_CANCELLATION_PENDING =
  "Task reassigned: runtime cancellation pending";
export const TASK_OWNER_CANCELLATION_COMPLETE = "Task reassigned";
export const TASK_OWNER_CANCELLATION_RETRY_AT_KEY = "tasks:ownerCancellationRetryAt";
export const TASK_OWNER_CANCELLATION_REASONS = [
  TASK_OWNER_CANCELLATION_PENDING,
  TASK_OWNER_CANCELLATION_COMPLETE,
];

type TaskOwner = { id: string; assignee_id: string | null };

export class TaskOwnerHandoffError extends Error {
  constructor() {
    super("Task ownership changed; this agent run has stopped.");
    this.name = "TaskOwnerHandoffError";
  }
}

export async function captureTaskRunOwners(
  sql: PostgresSql,
  taskIds?: readonly string[],
): Promise<TaskOwner[]> {
  if (taskIds?.length === 0) return [];
  return sql.exec<TaskOwner>(
    `SELECT DISTINCT tasks.id, tasks.assignee_id FROM tasks
     JOIN agent_tasks ON agent_tasks.task_id = tasks.id
     WHERE tasks.deleted_at IS NULL AND agent_tasks.deleted_at IS NULL
       AND agent_tasks.kind <> 'chat'
       AND agent_tasks.status = ANY($1::text[])
       ${taskIds ? "AND tasks.id = ANY($2::text[])" : ""}`,
    ACTIVE_AGENT_TASK_STATUSES,
    ...(taskIds ? [taskIds] : []),
  );
}

export async function stopHandedOffTaskRuns(
  sql: PostgresSql,
  owners: readonly TaskOwner[],
): Promise<void> {
  if (owners.length === 0) return;
  await sql.exec(
    `UPDATE agent_tasks SET status = 'stopped', error = $3,
       completed_at = $4
     FROM tasks JOIN unnest($1::text[], $2::text[]) AS previous(id, assignee_id)
       ON previous.id = tasks.id
     WHERE agent_tasks.task_id = tasks.id AND agent_tasks.deleted_at IS NULL
       AND agent_tasks.kind <> 'chat'
       AND agent_tasks.status = ANY($5::text[])
       AND tasks.assignee_id IS DISTINCT FROM previous.assignee_id
       AND (tasks.assignee_id IS NULL
         OR EXISTS (SELECT 1 FROM "user" WHERE id = tasks.assignee_id AND kind = 'person')
         OR NOT EXISTS (SELECT 1 FROM agents WHERE id = tasks.assignee_id AND bot_config IS NOT NULL))`,
    owners.map((owner) => owner.id),
    owners.map((owner) => owner.assignee_id),
    TASK_OWNER_CANCELLATION_PENDING,
    new Date().toISOString(),
    ACTIVE_AGENT_TASK_STATUSES,
  );
}

export async function assertAgentTaskNotHandedOff(
  sql: PostgresSql,
  agentTaskId: string,
): Promise<void> {
  const [stopped] = await sql.exec(
    `SELECT id FROM agent_tasks WHERE id = $1 AND status = 'stopped'
       AND error = ANY($2::text[]) LIMIT 1`,
    agentTaskId,
    TASK_OWNER_CANCELLATION_REASONS,
  );
  if (stopped) throw new TaskOwnerHandoffError();
}

export async function drainTaskOwnerCancellations(
  db: TenantDb,
  abort: (agentTaskId: string) => Promise<unknown>,
): Promise<{ failures: unknown[] }> {
  const rows = await db.sqlTransaction((sql) =>
    sql.exec<{ id: string }>(
      `SELECT id FROM agent_tasks WHERE status = 'stopped' AND error = $1`,
      TASK_OWNER_CANCELLATION_PENDING,
    ),
  );
  const results = await Promise.allSettled(
    rows.map(async ({ id }) => {
      await abort(id);
      await db.sqlTransaction((sql) =>
        sql.exec(
          `UPDATE agent_tasks SET error = $2
           WHERE id = $1 AND status = 'stopped' AND error = $3`,
          id,
          TASK_OWNER_CANCELLATION_COMPLETE,
          TASK_OWNER_CANCELLATION_PENDING,
        ),
      );
    }),
  );
  return {
    failures: results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    ),
  };
}
