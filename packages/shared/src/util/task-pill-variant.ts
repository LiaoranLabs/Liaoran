import { recurringSchedulePatch } from "../task-schedule.ts";
import type { Task, TaskStatus } from "../schemas/index";
import { nextDueFromRecurrence } from "../recurrence.ts";
import { getTaskEventTrigger } from "../task-events.ts";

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

export function getTaskStateValue(
  task: {
    status: TaskStatus;
    dueDate?: unknown;
    trigger?: unknown;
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
  if (
    task.status === "next" &&
    (task.dueDate || getTaskEventTrigger(task.trigger)) &&
    options.agentOwned
  ) {
    return "scheduled";
  }
  if (task.status === "inbox") return "inbox";
  return "next";
}

export function getTaskPillVariant(
  task: {
    status: TaskStatus;
    dueDate?: unknown;
    trigger?: unknown;
  },
  options: { agentOwned?: boolean } = {},
): TaskPillVariant {
  if (task.status === "in_progress") return "in_progress";
  if (task.status === "blocked") return "blocked";
  return getTaskStateValue(task, options);
}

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

export function buildMarkDonePatch(task: Task): Partial<Task> {
  if (task.recurrence) {
    const previousDue = task.dueDate ? new Date(task.dueDate) : null;
    const nextDue = nextDueFromRecurrence(
      task.recurrence,
      previousDue,
      new Date(),
      task,
    );
    if (nextDue) {
      return {
        status: "next",
        ...recurringSchedulePatch(task, nextDue),
        completedAt: null,
      };
    }
  }

  return { status: "done", completedAt: new Date() };
}
