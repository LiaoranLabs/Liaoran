import type { TranslationKey } from "./locales/schema.ts";
import {
  TaskTriggerSchema,
  type TaskStatus,
  type TaskTrigger,
} from "./schemas/index.ts";
import {
  AUTOMATION_PAUSED_STATUSES,
  TERMINAL_STATUSES,
} from "./task-reminders.ts";
import {
  formatTaskSchedule,
  type TaskAutomationSchedule,
  type TaskScheduleChange,
} from "./task-schedule.ts";

export type TaskEvent = TaskTrigger["event"];

export const TASK_EVENTS = TaskTriggerSchema.shape.event.options;

export const TASK_EVENT_LABEL_KEYS = {
  "task.created": "task.trigger.created",
  "task.updated": "task.trigger.updated",
} as const satisfies Record<TaskEvent, TranslationKey>;

export const TASK_EVENT_MENU_KEYS = {
  "task.created": "task.owner.menuOnCreated",
  "task.updated": "task.owner.menuOnUpdated",
} as const satisfies Record<TaskEvent, TranslationKey>;

export function getTaskEventTrigger(value: unknown): TaskTrigger | null {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const parsed = TaskTriggerSchema.safeParse(value);
  if (!parsed.success || parsed.data.enabled !== true) return null;
  return { event: parsed.data.event, enabled: true };
}

export function hasTaskSchedule(schedule: TaskAutomationSchedule): boolean {
  return schedule.dueDate != null || !!getTaskEventTrigger(schedule.trigger);
}

export function formatTaskAutomationSchedule(
  schedule: TaskAutomationSchedule,
  translate: (key: TranslationKey) => string,
): string | null {
  const trigger = getTaskEventTrigger(schedule.trigger);
  if (trigger) return translate(TASK_EVENT_LABEL_KEYS[trigger.event]);
  return formatTaskSchedule(schedule);
}

export function taskIdleStatusKey(task: { trigger?: unknown }): TranslationKey {
  if (getTaskEventTrigger(task.trigger)) return "task.trigger.waiting";
  return "task.owner.unscheduled";
}

export function taskEventScheduleChange(
  event: TaskEvent | null,
): TaskScheduleChange {
  return {
    trigger: event ? { event, enabled: true } : null,
    dueDate: null,
    time: null,
    timezone: null,
    recurrence: null,
    alarmEnabled: false,
  };
}

export interface RunNowOption {
  label: string;
  selected: boolean;
  onSelect: () => void;
}

export function taskTriggerOptions(
  current: TaskEvent | null,
  runNow: RunNowOption | undefined,
  translate: (key: TranslationKey) => string,
  onChange: (event: TaskEvent | null) => void,
): (RunNowOption & { key: string })[] {
  const options = [null, ...TASK_EVENTS].map((event) => ({
    key: event ?? "scheduled",
    label: translate(
      event ? TASK_EVENT_LABEL_KEYS[event] : "task.trigger.scheduled",
    ),
    selected: !runNow?.selected && current === event,
    onSelect: () => {
      if (runNow?.selected || current !== event) onChange(event);
    },
  }));
  return runNow ? [{ key: "run-now", ...runNow }, ...options] : options;
}

export function isTaskEventControlActive(
  task: { status: string; assigneeId?: string | null; trigger?: unknown },
  event: TaskEvent,
): boolean {
  const status = task.status as TaskStatus;
  return (
    !!task.assigneeId &&
    !TERMINAL_STATUSES.has(status) &&
    !AUTOMATION_PAUSED_STATUSES.has(status) &&
    getTaskEventTrigger(task.trigger)?.event === event
  );
}

export function taskEventTriggerMatches(
  task: {
    id: string;
    status: string;
    assigneeId?: string | null;
    trigger?: unknown;
  },
  event: { taskId: string; event: TaskEvent },
): boolean {
  return task.id !== event.taskId && isTaskEventControlActive(task, event.event);
}
