import { isOpenStatus, type Task } from "@liaoran/shared";

export const STALE_INBOX_DAYS = 7;
export const STUCK_WAITING_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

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

/**
 * A project is "stalled" when it has at least one open task but none
 * with status="next" — i.e. there's work to do but no work picked up.
 * An empty project (zero open tasks) is NOT stalled; it's just empty.
 */
export function isStalledProject(projectId: string, tasks: Task[]): boolean {
  let hasOpen = false;
  for (const t of tasks) {
    if (t.projectId !== projectId) continue;
    if (!isOpenStatus(t.status)) continue;
    hasOpen = true;
    if (t.status === "next") return false;
  }
  return hasOpen;
}
