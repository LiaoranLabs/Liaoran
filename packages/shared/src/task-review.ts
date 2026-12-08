import type { TranslationKey } from "./locales/schema";

export interface TaskReviewFields {
  agentLastRunId?: string | null;
  agentLastTouchedAt?: Date | string | null;
  agentReviewedAt?: Date | string | null;
}

export function isAwaitingReviewTask(task: TaskReviewFields): boolean {
  if (!task.agentLastRunId) return false;
  if (!task.agentReviewedAt) return true;
  if (!task.agentLastTouchedAt) return false;
  return (
    new Date(task.agentLastTouchedAt).getTime() >
    new Date(task.agentReviewedAt).getTime()
  );
}

export function pinAwaitingReview<T extends TaskReviewFields>(
  tasks: readonly T[],
): T[] {
  const pending: T[] = [];
  const rest: T[] = [];
  for (const task of tasks) {
    (isAwaitingReviewTask(task) ? pending : rest).push(task);
  }
  return [...pending, ...rest];
}

export function isAgentLastToucher(
  task: Pick<TaskReviewFields, "agentLastRunId" | "agentLastTouchedAt"> & {
    updatedAt?: Date | string | null;
  },
): boolean {
  if (!task.agentLastRunId || !task.agentLastTouchedAt || !task.updatedAt) {
    return false;
  }
  return (
    new Date(task.agentLastTouchedAt).getTime() >=
    new Date(task.updatedAt).getTime()
  );
}

export const ACTIVE_AGENT_TASK_STATUSES = [
  "pending",
  "running",
  "discussion",
  "awaiting_approval",
] as const;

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

export function agentTaskStatusLabelKey(status: string): TranslationKey | null {
  return (
    (AGENT_TASK_STATUS_LABEL_KEYS as Record<string, TranslationKey>)[status] ??
    null
  );
}

export function agentRunAwaitsComment(run: {
  status: string;
  kind: string;
}): boolean {
  return run.status === "discussion" && run.kind !== "chat";
}

export function isActiveAgentTaskStatus(status: string): boolean {
  return (ACTIVE_AGENT_TASK_STATUSES as readonly string[]).includes(status);
}

export function findActiveAgentRun<R extends { status: string }>(
  rows: readonly R[],
): R | undefined {
  return rows.find((row) => isActiveAgentTaskStatus(row.status));
}

export function taskTerminalRunId(
  task: Pick<TaskReviewFields, "agentLastRunId">,
  newestFirstRuns: readonly { id: string; status: string }[],
): string | null {
  return (
    findActiveAgentRun(newestFirstRuns)?.id ??
    newestFirstRuns[0]?.id ??
    task.agentLastRunId ??
    null
  );
}
