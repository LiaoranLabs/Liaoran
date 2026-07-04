/**
 * A task is "awaiting review" when an agent_task has touched it and
 * the user hasn't acked the activity yet. Shared by the cloud
 * service (queryTasks SQL union + post-filter pass) and the web
 * filter helpers + row/card decoration so the predicate stays in
 * one place.
 */
export function isAwaitingReviewTask(task: {
  agentLastRunId?: string | null;
  agentLastTouchedAt?: Date | string | null;
  agentReviewedAt?: Date | string | null;
}): boolean {
  if (!task.agentLastRunId) return false;
  if (!task.agentReviewedAt) return true;
  if (!task.agentLastTouchedAt) return false;
  return (
    new Date(task.agentLastTouchedAt).getTime() >
    new Date(task.agentReviewedAt).getTime()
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
