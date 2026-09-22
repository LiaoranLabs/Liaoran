import { getTaskReminderTriggerAt } from "./task-reminders.ts";
import { DAY_MS } from "./constants.ts";
import type { TranslationKey } from "./locales/schema";
import type { TaskRecurrence } from "./schemas/index";
import {
  taskCalendarDate,
  taskDueDate,
  zonedTaskDate,
  type TaskSchedule,
} from "./task-schedule.ts";
import { addDays, startOfDay } from "./util/date.ts";

function intervalStepMs(recurrence: TaskRecurrence): number | null {
  const minutes = recurrence.intervalMinutes;
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return null;
  return Math.round(minutes) * 60_000;
}

export const HOURLY_RECURRENCE: TaskRecurrence = {
  rule: "interval",
  intervalMinutes: 60,
  strategy: "fluid",
};

export function isHourlyRecurrence(
  recurrence: TaskRecurrence | null | undefined,
): boolean {
  return recurrence?.rule === "interval" && recurrence.intervalMinutes === 60;
}

type RecurrenceIntervalUnit = "minute" | "hour" | "day";

function describeRecurrenceInterval(intervalMinutes: number): {
  count: number;
  unit: RecurrenceIntervalUnit;
} {
  if (intervalMinutes % 1440 === 0) {
    return { count: intervalMinutes / 1440, unit: "day" };
  }
  if (intervalMinutes % 60 === 0) {
    return { count: intervalMinutes / 60, unit: "hour" };
  }
  return { count: intervalMinutes, unit: "minute" };
}

const RECURRENCE_INTERVAL_UNIT_LABEL_KEYS: Record<
  RecurrenceIntervalUnit,
  TranslationKey
> = {
  minute: "task.detail.recurrence.everyMinutes",
  hour: "task.detail.recurrence.everyHours",
  day: "task.detail.recurrence.everyDays",
};

export const DEV_MINUTE_PRESET_MINUTES = [1, 5] as const;

export function minuteIntervalRecurrence(minutes: number): TaskRecurrence {
  return { rule: "interval", intervalMinutes: minutes, strategy: "fluid" };
}

export function matchedMinutePreset(
  recurrence: TaskRecurrence,
  presets: readonly number[],
): number | null {
  if (recurrence.rule !== "interval") return null;
  const minutes = recurrence.intervalMinutes ?? 0;
  return presets.includes(minutes) ? minutes : null;
}

export function formatRecurrenceLabel(
  recurrence: Pick<TaskRecurrence, "rule" | "intervalMinutes">,
  translate: (key: TranslationKey) => string,
): string {
  if (recurrence.rule !== "interval") {
    return translate(
      `task.detail.recurrence.${recurrence.rule}` as TranslationKey,
    );
  }
  const minutes = recurrence.intervalMinutes;
  if (!minutes || minutes <= 0) {
    return translate("task.detail.recurrence.interval");
  }

  if (isHourlyRecurrence(recurrence as TaskRecurrence)) {
    return translate("task.detail.recurrence.hourly");
  }
  const { count, unit } = describeRecurrenceInterval(minutes);
  return translate(RECURRENCE_INTERVAL_UNIT_LABEL_KEYS[unit]).replace(
    "{count}",
    String(count),
  );
}

export function nextDueFromRecurrence(
  recurrence: TaskRecurrence,
  previousDue: Date | null,
  now: Date,
  schedule: Pick<TaskSchedule, "time" | "timezone"> = {},
): Date | null {
  const anchor = previousDue ? new Date(previousDue) : new Date(now);

  let next = new Date(anchor);
  if (schedule.timezone && recurrence.rule !== "interval") {
    const day = zonedTaskDate(anchor, schedule.timezone);
    const duration = {
      daily: { days: 1 },
      weekly: { weeks: 1 },
      monthly: { months: 1 },
      yearly: { years: 1 },
    }[recurrence.rule];
    next = taskDueDate(
      day.add(duration),
      schedule.time ?? null,
      schedule.timezone,
    );
  } else {
    switch (recurrence.rule) {
      case "daily":
        next.setDate(next.getDate() + 1);
        break;
      case "weekly":
        next.setDate(next.getDate() + 7);
        break;
      case "monthly":
        next.setMonth(next.getMonth() + 1);
        break;
      case "yearly":
        next.setFullYear(next.getFullYear() + 1);
        break;
      case "interval": {
        const stepMs = intervalStepMs(recurrence);
        if (stepMs === null) return null;

        if (schedule.timezone && schedule.time == null) {
          next = getTaskReminderTriggerAt(next, schedule);
        }
        const behindMs = now.getTime() - next.getTime();
        const steps = behindMs >= 0 ? Math.floor(behindMs / stepMs) + 1 : 1;
        next.setTime(next.getTime() + steps * stepMs);
        break;
      }
    }
  }

  if (recurrence.until) {
    const until = new Date(recurrence.until);
    if (Number.isFinite(until.getTime()) && next.getTime() > until.getTime()) {
      return null;
    }
  }

  return next;
}

export function nextRecurrenceOccurrenceAfter(
  recurrence: TaskRecurrence,
  anchor: Date,
  now: Date,
  schedule: Pick<TaskSchedule, "time" | "timezone"> = {},
): Date | null {
  let cursor = new Date(anchor);
  for (let i = 0; i < 1000; i++) {
    const next = nextDueFromRecurrence(recurrence, cursor, now, schedule);
    if (next === null) return null;
    const trigger =
      recurrence.rule === "interval"
        ? next
        : getTaskReminderTriggerAt(next, schedule);
    if (trigger.getTime() > now.getTime()) return next;
    cursor = next;
  }
  return null;
}

export function expandRecurrenceInRange(
  recurrence: TaskRecurrence,
  start: Date,
  rangeEnd: Date,
  maxOccurrences = 90,
  schedule: Pick<TaskSchedule, "time" | "timezone"> = {},
): Date[] {
  const occurrences: Date[] = [];
  const cursor = new Date(start);
  const endMs = rangeEnd.getTime();
  if (!Number.isFinite(cursor.getTime()) || !Number.isFinite(endMs)) return [];
  const untilMs = recurrence.until
    ? (() => {
        const u = new Date(recurrence.until);
        return Number.isFinite(u.getTime()) ? u.getTime() : null;
      })()
    : null;

  while (occurrences.length < maxOccurrences) {
    const dateOnly =
      schedule.timezone &&
      schedule.time == null &&
      (recurrence.rule !== "interval" || occurrences.length === 0);
    const calendarDate = dateOnly
      ? taskCalendarDate({ ...schedule, dueDate: cursor })!
      : cursor;
    if (calendarDate.getTime() > endMs) break;
    if (untilMs !== null && cursor.getTime() > untilMs) break;
    occurrences.push(new Date(cursor));
    if (schedule.timezone && recurrence.rule !== "interval") {
      const next = nextDueFromRecurrence(recurrence, cursor, cursor, schedule);
      if (!next) break;
      cursor.setTime(next.getTime());
      continue;
    }
    switch (recurrence.rule) {
      case "daily":
        cursor.setDate(cursor.getDate() + 1);
        break;
      case "weekly":
        cursor.setDate(cursor.getDate() + 7);
        break;
      case "monthly":
        cursor.setMonth(cursor.getMonth() + 1);
        break;
      case "yearly":
        cursor.setFullYear(cursor.getFullYear() + 1);
        break;
      case "interval": {
        const stepMs = intervalStepMs(recurrence);
        if (stepMs === null) return occurrences;
        if (dateOnly) {
          cursor.setTime(getTaskReminderTriggerAt(cursor, schedule).getTime());
        }
        if (stepMs >= DAY_MS) {
          cursor.setTime(cursor.getTime() + stepMs);
          break;
        }

        const nextDayStart = addDays(startOfDay(calendarDate), 1);
        const steps = Math.ceil(
          (nextDayStart.getTime() - cursor.getTime()) / stepMs,
        );
        cursor.setTime(cursor.getTime() + steps * stepMs);
        break;
      }
    }
  }
  return occurrences;
}
