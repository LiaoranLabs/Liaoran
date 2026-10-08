import { DAY_MS } from "./constants.ts";
import { zonedTaskDate, type TaskSchedule } from "./task-schedule.ts";

export const REMINDER_DELIVERY_GRACE_MS = 60 * 60 * 1000;
import type { Task, TaskStatus } from "./schemas/index";

export const TASK_REMINDER_CHANNEL_ID = "task-reminders";
export const TASK_REMINDER_KIND = "task-due";

export const TERMINAL_STATUSES = new Set<TaskStatus>(["done", "archived"]);

export const AUTOMATION_PAUSED_STATUSES = new Set<TaskStatus>([
  "blocked",
  "someday",
]);

export type TaskReminderSource = "dueDate";

export interface TaskReminderRequest {
  taskId: string;
  title: string;
  triggerAt: Date;
  source: TaskReminderSource;

  dispatchOnly?: boolean;
}

type ReminderTask = Pick<Task, "id" | "title" | "status" | "dueDate"> & {
  assigneeId?: string | null;
  time?: string | null;
  timezone?: string | null;
};

function coerceDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function isEndOfDaySentinel(date: Date): boolean {
  const ms = date.getMilliseconds();
  return date.getSeconds() === 59 && (ms === 999 || ms === 0);
}

function isDateOnlyValue(date: Date): boolean {
  return isEndOfDaySentinel(date);
}

function dateOnlyDayStart(date: Date): Date {
  const tickToNextMidnightMs = date.getMilliseconds() === 999 ? 1 : 1000;
  return new Date(date.getTime() + tickToNextMidnightMs - DAY_MS);
}

/** Date-only tasks store day end, but their automation runs at day start. */
export function getTaskReminderTriggerAt(
  dueDate: Date,
  schedule: Pick<TaskSchedule, "time" | "timezone"> = {},
): Date {
  if (schedule.timezone) {
    if (schedule.time != null) return dueDate;
    return new Date(
      zonedTaskDate(dueDate, schedule.timezone).toZonedDateTime(
        schedule.timezone,
      ).epochMilliseconds,
    );
  }
  // Legacy tasks have no recorded zone; preserve their original trigger.
  return isDateOnlyValue(dueDate) ? dateOnlyDayStart(dueDate) : dueDate;
}

function sourceDate(
  task: ReminderTask,
  source: TaskReminderSource,
): Date | null {
  void source;
  return coerceDate(task.dueDate);
}

function reminderKey(
  taskId: string,
  source: TaskReminderSource | undefined,
): string {
  return `${source ?? "dueDate"}:${taskId}`;
}

export function buildTaskReminderRequests({
  task,
  now = new Date(),
  sources = ["dueDate"],
  futureOnly = true,
  isAutomation = false,
}: {
  task: ReminderTask;
  now?: Date;
  sources?: TaskReminderSource[];
  futureOnly?: boolean;

  isAutomation?: boolean;
}): TaskReminderRequest[] {
  if (
    TERMINAL_STATUSES.has(task.status) ||
    (isAutomation && AUTOMATION_PAUSED_STATUSES.has(task.status))
  ) {
    return [];
  }

  const out: TaskReminderRequest[] = [];
  for (const source of sources) {
    const dueDate = sourceDate(task, source);
    if (!dueDate) continue;
    const dispatchOnly = task.timezone
      ? task.time == null
      : isDateOnlyValue(dueDate);
    if (dispatchOnly && !task.assigneeId) continue;
    const triggerAt = getTaskReminderTriggerAt(dueDate, task);
    if (
      futureOnly &&
      triggerAt.getTime() < now.getTime() - REMINDER_DELIVERY_GRACE_MS
    ) {
      continue;
    }
    out.push({
      taskId: task.id,
      title: task.title,
      triggerAt,
      source,
      ...(dispatchOnly ? { dispatchOnly } : {}),
    });
  }
  return out;
}
