import type { Task, TaskStatus } from "./schemas/index";

export const TASK_REMINDER_CHANNEL_ID = "task-reminders";
export const TASK_REMINDER_KIND = "task-due";

const TERMINAL_STATUSES = new Set<TaskStatus>(["done", "archived"]);

export type TaskReminderSource = "dueDate" | "reviewAt";

export interface ScheduledTaskReminder {
  id: string;
  taskId: string;
  dueTime: string;
  title?: string;
  source?: TaskReminderSource;
}

export interface TaskReminderRequest {
  taskId: string;
  title: string;
  triggerAt: Date;
  source: TaskReminderSource;
}

export interface TaskReminderPlan {
  cancelIds: string[];
  schedule: TaskReminderRequest[];
}

type ReminderTask = Pick<
  Task,
  "id" | "title" | "status" | "dueDate" | "reviewAt"
>;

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

function sourceDate(task: ReminderTask, source: TaskReminderSource): Date | null {
  return coerceDate(source === "dueDate" ? task.dueDate : task.reviewAt);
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
}: {
  task: ReminderTask;
  now?: Date;
  sources?: TaskReminderSource[];
  futureOnly?: boolean;
}): TaskReminderRequest[] {
  if (TERMINAL_STATUSES.has(task.status)) return [];

  const out: TaskReminderRequest[] = [];
  for (const source of sources) {
    const triggerAt = sourceDate(task, source);
    if (!triggerAt) continue;
    if (isDateOnlySentinel(triggerAt)) continue;
    if (futureOnly && triggerAt.getTime() <= now.getTime()) continue;
    out.push({
      taskId: task.id,
      title: task.title,
      triggerAt,
      source,
    });
  }
  return out;
}

export function buildTaskReminderPlan({
  tasks,
  scheduled,
  now = new Date(),
  sources = ["dueDate"],
}: {
  tasks: ReminderTask[];
  scheduled: ScheduledTaskReminder[];
  now?: Date;
  sources?: TaskReminderSource[];
}): TaskReminderPlan {
  const desired = new Map<string, TaskReminderRequest>();
  for (const task of tasks) {
    for (const request of buildTaskReminderRequests({ task, now, sources })) {
      desired.set(reminderKey(request.taskId, request.source), request);
    }
  }

  const cancelIds: string[] = [];
  const keptKeys = new Set<string>();

  for (const reminder of scheduled) {
    const key = reminderKey(reminder.taskId, reminder.source);
    const request = desired.get(key);
    const dueTime = request?.triggerAt.toISOString();
    if (
      !request ||
      reminder.dueTime !== dueTime ||
      reminder.title !== request.title ||
      keptKeys.has(key)
    ) {
      cancelIds.push(reminder.id);
      continue;
    }
    keptKeys.add(key);
  }

  const schedule = [...desired.values()].filter(
    (request) => !keptKeys.has(reminderKey(request.taskId, request.source)),
  );

  return { cancelIds, schedule };
}
