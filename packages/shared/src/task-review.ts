/**
 * A task is "awaiting review" when an agent_task has touched it and
 * the user hasn't acked the activity yet. Shared by the cloud
 * service (queryTasks SQL union + post-filter pass) and the web
 * filter helpers + row/card decoration so the predicate stays in
 * one place.
 */
export function isAwaitingReviewTask(task: {
  clarifyLastRunId?: string | null;
  clarifyLastTouchedAt?: Date | string | null;
  clarifyReviewedAt?: Date | string | null;
}): boolean {
  if (!task.clarifyLastRunId) return false;
  if (!task.clarifyReviewedAt) return true;
  if (!task.clarifyLastTouchedAt) return false;
  return (
    new Date(task.clarifyLastTouchedAt).getTime() >
    new Date(task.clarifyReviewedAt).getTime()
  );
}

/**
 * Agent-task statuses that count as "in flight" from the user's
 * perspective. `discussion` is included — a chat awaiting input is
 * still "open" on the row.
 */
export const ACTIVE_AGENT_TASK_STATUSES = [
  "pending",
  "running",
  "discussion",
] as const;
export type ActiveAgentTaskStatus = (typeof ACTIVE_AGENT_TASK_STATUSES)[number];
