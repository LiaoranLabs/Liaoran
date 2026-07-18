import { DAY_MS } from "./constants.ts";

/**
 * A reminder whose trigger just passed is still DELIVERABLE for this
 * long: the fire path delivers late-but-graced reminders, and the
 * reconcile path must keep (not delete) not-yet-fired entries inside
 * the same window — otherwise any task write racing the alarm erases a
 * pending reminder forever. Beyond the grace it's stale residue.
 */
export const REMINDER_DELIVERY_GRACE_MS = 60 * 60 * 1000;
import type { Task, TaskStatus } from "./schemas/index";

export const TASK_REMINDER_CHANNEL_ID = "task-reminders";
export const TASK_REMINDER_KIND = "task-due";

const TERMINAL_STATUSES = new Set<TaskStatus>(["done", "archived"]);

export type TaskReminderSource = "dueDate";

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
  /** Date-only due on an assigned task: the trigger exists solely to
   * start the assignee's scheduled run at the day's local midnight —
   * if dispatch declines, the fire path must NOT fall back to a push
   * (a midnight notification the "date-only never reminds humans"
   * rule forbids). */
  dispatchOnly?: boolean;
}

export interface TaskReminderPlan {
  cancelIds: string[];
  schedule: TaskReminderRequest[];
}

type ReminderTask = Pick<Task, "id" | "title" | "status" | "dueDate"> & {
  assigneeId?: string | null;
};

function coerceDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

// Picker chips store date-only as end-of-day in the CLIENT's local
// timezone (…T23:59:59.999 local), so hour checks against the server
// clock miss every non-UTC user. Sub-minute precision is the reliable
// sentinel: nothing in the app produces user-picked times with
// seconds=59 — pickers and the quick-add parser are minute-granular.
function isEndOfDaySentinel(date: Date): boolean {
  const ms = date.getMilliseconds();
  return date.getSeconds() === 59 && (ms === 999 || ms === 0);
}

function isDateOnlyValue(date: Date): boolean {
  // The end-of-day sentinel is the ONE canonical date-only shape
  // (pickers, quick-add parser, and the agent tool all emit it). A
  // midnight heuristic is forbidden here: 08:00 UTC+8 IS 00:00 UTC,
  // and the old UTC-midnight check silently ate those reminders.
  return isEndOfDaySentinel(date);
}

/** Start of the due day for a date-only value, computed in the
 * CLIENT's timezone without knowing it: the end-of-day sentinel is one
 * tick short of the next local midnight, so completing that tick and
 * subtracting a day lands exactly on the due day's local 00:00:00. */
function dateOnlyDayStart(date: Date): Date {
  const tickToNextMidnightMs = date.getMilliseconds() === 999 ? 1 : 1000;
  return new Date(date.getTime() + tickToNextMidnightMs - DAY_MS);
}

function sourceDate(task: ReminderTask, source: TaskReminderSource): Date | null {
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
}: {
  task: ReminderTask;
  now?: Date;
  sources?: TaskReminderSource[];
  futureOnly?: boolean;
}): TaskReminderRequest[] {
  if (TERMINAL_STATUSES.has(task.status)) return [];

  const out: TaskReminderRequest[] = [];
  for (const source of sources) {
    let triggerAt = sourceDate(task, source);
    if (!triggerAt) continue;
    // Date-only dues (picker end-of-day / parser midnight sentinels)
    // don't remind humans. An ASSIGNED task still schedules — at the
    // due day's local 00:00:00 — so the assignee (an agent, via the
    // scheduled dispatch) starts on the day even without a picked
    // time.
    let dispatchOnly = false;
    if (isDateOnlyValue(triggerAt)) {
      if (!task.assigneeId) continue;
      triggerAt = dateOnlyDayStart(triggerAt);
      dispatchOnly = true;
    }
    if (
      futureOnly &&
      triggerAt.getTime() <= now.getTime() - REMINDER_DELIVERY_GRACE_MS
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
