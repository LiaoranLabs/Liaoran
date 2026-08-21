import type { Task, TaskStatus } from "../schemas/index";
import { nextDueFromRecurrence } from "../recurrence.ts";

export type TaskStateValue =
  | "inbox"
  | "next"
  | "waiting"
  | "scheduled"
  | "someday"
  | "reference"
  | "done"
  | "archived";

export type TaskPillVariant = TaskStateValue | "in_progress" | "blocked";

/**
 * Collapses raw status + dueDate into the canonical state value the
 * detail UI displays. `scheduled` is derived (status: next + dueDate
 * + Liaoran owns it — the due time will WAKE THE AGENT), not a real
 * DB status. A human-owned task with a due date is just a task with a
 * deadline and keeps its plain status.
 */
export function getTaskStateValue(
  task: {
    status: TaskStatus;
    dueDate?: unknown;
  },
  options: { agentOwned?: boolean } = {},
): TaskStateValue {
  if (
    task.status === "waiting" ||
    task.status === "someday" ||
    task.status === "reference" ||
    task.status === "done" ||
    task.status === "archived"
  ) {
    return task.status;
  }
  if (task.status === "next" && task.dueDate && options.agentOwned) {
    return "scheduled";
  }
  if (task.status === "inbox") return "inbox";
  return "next";
}

/**
 * Like getTaskStateValue but surfaces the two raw statuses that the
 * detail pill treats specially (in_progress, blocked).
 */
export function getTaskPillVariant(
  task: {
    status: TaskStatus;
    dueDate?: unknown;
  },
  options: { agentOwned?: boolean } = {},
): TaskPillVariant {
  if (task.status === "in_progress") return "in_progress";
  if (task.status === "blocked") return "blocked";
  return getTaskStateValue(task, options);
}

/**
 * Open tasks whose due instant has passed. Shared by the web and
 * mobile overdue badges — the diagnostic for "why isn't the agent
 * running this": an overdue assigned task means the loop is NOT
 * running (blocked, or it was unassigned when the time hit).
 */
export function isOverdueTask(
  task: { status: TaskStatus; dueDate?: Date | string | null },
  now: Date,
): boolean {
  if (!task.dueDate) return false;
  if (
    !["inbox", "next", "in_progress", "waiting", "blocked"].includes(
      task.status,
    )
  ) {
    return false;
  }
  const due =
    task.dueDate instanceof Date ? task.dueDate : new Date(task.dueDate);
  return due.getTime() < now.getTime();
}

/**
 * Patch to apply when the user marks a task done. Mirrors the
 * server's bump-on-done logic in cloud/src/services/task.ts so the
 * optimistic UI flips to the next occurrence immediately instead of
 * flashing through `done` while the round-trip completes.
 */
export function buildMarkDonePatch(task: Task): Partial<Task> {
  if (task.recurrence) {
    const previousDue = task.dueDate ? new Date(task.dueDate) : null;
    const nextDue = nextDueFromRecurrence(
      task.recurrence,
      previousDue,
      new Date(),
    );
    if (nextDue) {
      return { status: "next", dueDate: nextDue, completedAt: null };
    }
  }
  // Terminal done — stamp the completion time.
  return { status: "done", completedAt: new Date() };
}
