import type { TranslationKey } from "./locales/schema";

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
 * True when an agent made the LAST write to this task row. Every agent
 * write through the task services stamps `agentLastTouchedAt` with the
 * same timestamp it writes to `updatedAt` (agentReviewStamp), while
 * human writes bump `updatedAt` alone — so stamp >= updatedAt means
 * "agent wrote last". Used by the task_changes feed to filter the
 * agent's own writes out of the incremental window. ISO-8601 strings
 * compare correctly as text; Date values are normalized. Known LWW
 * boundary: an agent overwrite masks the human edit before it.
 */
export function isAgentLastToucher(task: {
  agentLastRunId?: string | null;
  agentLastTouchedAt?: Date | string | null;
  updatedAt?: Date | string | null;
}): boolean {
  if (!task.agentLastRunId || !task.agentLastTouchedAt || !task.updatedAt) {
    return false;
  }
  return (
    new Date(task.agentLastTouchedAt).getTime() >=
    new Date(task.updatedAt).getTime()
  );
}

/**
 * Agent-task statuses that count as "in flight" from the user's
 * perspective. `discussion` (a chat awaiting the user's reply) and
 * `awaiting_approval` (a run paused on an approval gate) are included —
 * both are "open" on the row and need the user to act.
 */
export const ACTIVE_AGENT_TASK_STATUSES = [
  "pending",
  "running",
  "discussion",
  "awaiting_approval",
] as const;

/** Every status an agent_task row can hold. */
export type AgentTaskStatus = (typeof AGENT_TASK_STATUSES)[number];
export const AGENT_TASK_STATUSES = [
  "pending",
  "running",
  "discussion",
  "awaiting_approval",
  "completed",
  "failed",
  "stopped",
] as const;

/**
 * Canonical status → label key, shared by every web and mobile badge
 * so run states never render as raw enum strings. Surfaces with richer
 * copy (e.g. the task-row pills' "Waiting for your reply") keep their
 * own keys; this map is the generic short label.
 */
export const AGENT_TASK_STATUS_LABEL_KEYS: Record<
  AgentTaskStatus,
  TranslationKey
> = {
  pending: "agentTask.status.pending",
  running: "agentTask.status.running",
  discussion: "agentTask.status.discussion",
  awaiting_approval: "agentTask.status.awaiting_approval",
  completed: "agentTask.status.completed",
  failed: "agentTask.status.failed",
  stopped: "agentTask.status.stopped",
};

export function agentTaskStatusLabelKey(
  status: string,
): TranslationKey | null {
  return (AGENT_TASK_STATUS_LABEL_KEYS as Record<string, TranslationKey>)[
    status
  ] ?? null;
}

/**
 * A run parked in "discussion" that treats the user's next task comment
 * as its wake-up. Sidebar chats (agent-chat) also sit in "discussion"
 * between turns but own their reply channel (the chat socket), so they
 * are excluded. Mirrors the server's parkOnQuestion registry rule —
 * keep in sync with packages/agent-core KIND_REGISTRY.
 */
export function agentRunAwaitsComment(run: {
  status: string;
  kind: string;
}): boolean {
  return run.status === "discussion" && run.kind !== "chat";
}

export function isActiveAgentTaskStatus(status: string): boolean {
  return (ACTIVE_AGENT_TASK_STATUSES as readonly string[]).includes(status);
}

/** First non-terminal run in the list — THE "active run" lookup;
 * call this instead of hand-rolling the find. */
export function findActiveAgentRun<R extends { status: string }>(
  rows: readonly R[],
): R | undefined {
  return rows.find((row) => isActiveAgentTaskStatus(row.status));
}
