import type { Task, TaskStatus } from "./schemas/index";

export const TASK_REMINDER_CHANNEL_ID = "task-reminders";
export const TASK_REMINDER_KIND = "task-due";

const TERMINAL_STATUSES = new Set<TaskStatus>(["done", "archived"]);

export interface ScheduledTaskReminder {
  id: string;
  taskId: string;
  dueTime: string;
  title?: string;
}

export interface TaskReminderRequest {
  taskId: string;
  title: string;
  triggerAt: Date;
}

export interface TaskReminderPlan {
  cancelIds: string[];
  schedule: TaskReminderRequest[];
}

type ReminderTask = Pick<Task, "id" | "title" | "status" | "dueDate">;

function coerceDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function isDateOnlySentinel(date: Date): boolean {
  return (
    date.getHours() === 23 &&
    date.getMinutes() === 59 &&
    date.getSeconds() === 59
  );
}

function getReminderRequest(
  task: ReminderTask,
  now: Date,
): TaskReminderRequest | null {
  if (TERMINAL_STATUSES.has(task.status)) return null;

  const dueDate = coerceDate(task.dueDate);
  if (!dueDate) return null;
  if (isDateOnlySentinel(dueDate)) return null;
  if (dueDate.getTime() <= now.getTime()) return null;

  return {
    taskId: task.id,
    title: task.title,
    triggerAt: dueDate,
  };
}

export function buildTaskReminderPlan({
  tasks,
  scheduled,
  now = new Date(),
}: {
  tasks: ReminderTask[];
  scheduled: ScheduledTaskReminder[];
  now?: Date;
}): TaskReminderPlan {
  const desired = new Map<string, TaskReminderRequest>();
  for (const task of tasks) {
    const request = getReminderRequest(task, now);
    if (request) desired.set(request.taskId, request);
  }

  const cancelIds: string[] = [];
  const keptTaskIds = new Set<string>();

  for (const reminder of scheduled) {
    const request = desired.get(reminder.taskId);
    const dueTime = request?.triggerAt.toISOString();
    if (
      !request ||
      reminder.dueTime !== dueTime ||
      reminder.title !== request.title ||
      keptTaskIds.has(reminder.taskId)
    ) {
      cancelIds.push(reminder.id);
      continue;
    }
    keptTaskIds.add(reminder.taskId);
  }

  const schedule = [...desired.values()].filter(
    (request) => !keptTaskIds.has(request.taskId),
  );

  return { cancelIds, schedule };
}
