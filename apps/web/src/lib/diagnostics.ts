import { isOverdueTask, type Task } from "@liaoran/shared";

export { isOverdueTask };

export const STALE_INBOX_DAYS = 7;
export const STUCK_WAITING_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export type TaskAttentionMarker = "overdue" | "staleCapture";

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Inbox tasks that have been sitting > STALE_INBOX_DAYS. */
export function isStaleCapture(task: Task, now: Date): boolean {
  if (task.status !== "inbox") return false;
  const created = toDate(task.createdAt);
  return now.getTime() - created.getTime() > STALE_INBOX_DAYS * DAY_MS;
}

/** Waiting tasks with no movement in > STUCK_WAITING_DAYS. */
export function isStuckWaiting(task: Task, now: Date): boolean {
  if (task.status !== "waiting") return false;
  const updated = toDate(task.updatedAt);
  return now.getTime() - updated.getTime() > STUCK_WAITING_DAYS * DAY_MS;
}

export function taskAttentionMarker(
  task: Task,
  now: Date,
): TaskAttentionMarker | null {
  if (isOverdueTask(task, now)) return "overdue";
  if (isStaleCapture(task, now)) return "staleCapture";
  return null;
}
