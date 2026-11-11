import { Temporal } from "@js-temporal/polyfill";
import type { TaskRecurrence, TaskTrigger } from "./schemas/index.ts";
import { deviceTimezone } from "./util/timezone.ts";
import { formatLocalDate, formatLocalTime, isEndOfDay } from "./util/date.ts";

export interface TaskSchedule {
  dueDate?: Date | string | null;
  time?: string | null;
  timezone?: string | null;
}

export interface TaskAutomationSchedule extends TaskSchedule {
  trigger?: TaskTrigger | null;
}

export interface TaskSchedulePatch {
  dueDate: Date | null;
  time: string | null;
  timezone: string;
}

export interface TaskScheduleChange {
  trigger?: TaskTrigger | null;
  dueDate: Date | null;
  time: string | null;
  timezone: string | null;
  recurrence: TaskRecurrence | null;
  alarmEnabled?: boolean;
}

export function hasTaskScheduleChanged(
  current: TaskSchedule,
  patch: TaskSchedule,
): boolean {
  const dateChanged =
    patch.dueDate !== undefined &&
    (patch.dueDate ? new Date(patch.dueDate).getTime() : null) !==
      (current.dueDate ? new Date(current.dueDate).getTime() : null);
  return (
    dateChanged ||
    (patch.time !== undefined && patch.time !== (current.time ?? null)) ||
    (patch.timezone !== undefined &&
      patch.timezone !== (current.timezone ?? null))
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function formatInstantInTimezone(date: Date, timezone: string): string {
  const zoned = Temporal.Instant.fromEpochMilliseconds(
    date.getTime(),
  ).toZonedDateTimeISO(timezone);
  const time = zoned.toPlainTime().toString({ smallestUnit: "minute" });
  return `${zoned.toPlainDate().toString()} ${WEEKDAYS[zoned.dayOfWeek - 1]} ${time}, ${timezone} (UTC${zoned.offset})`;
}

/** The clock time of an instant in the task's zone (also used by interval runs). */
export function timeInTimezone(date: Date, timezone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(date.getTime())
    .toZonedDateTimeISO(timezone)
    .toPlainTime()
    .toString({ smallestUnit: "minute" });
}

export function recurringSchedulePatch(
  schedule: TaskSchedule & { recurrence?: { rule: string } | null },
  dueDate: Date,
): { dueDate: Date; time: string | null; timezone: string | null } {
  let time = schedule.time ?? null;
  if (
    schedule.timezone &&
    schedule.recurrence?.rule === "interval" &&
    (!schedule.dueDate ||
      new Date(schedule.dueDate).getTime() !== dueDate.getTime())
  ) {
    time = timeInTimezone(dueDate, schedule.timezone);
  }
  return { dueDate, time, timezone: schedule.timezone ?? null };
}

export function zonedTaskDate(
  dueDate: Date,
  timezone: string,
): Temporal.PlainDate {
  return Temporal.Instant.fromEpochMilliseconds(dueDate.getTime())
    .toZonedDateTimeISO(timezone)
    .toPlainDate();
}

/** Keep date-only deadlines at day end; automation derives the same day's start. */
export function taskDueDate(
  date: string | Temporal.PlainDate,
  time: string | null,
  timezone: string,
): Date {
  const day = Temporal.PlainDate.from(date);
  const instant =
    time === null
      ? day
          .add({ days: 1 })
          .toZonedDateTime(timezone)
          .subtract({ milliseconds: 1 })
      : day.toZonedDateTime({ timeZone: timezone, plainTime: time });
  return new Date(instant.epochMilliseconds);
}

export function taskScheduleTime(schedule: TaskSchedule): string | null {
  if (!schedule.dueDate) return null;
  if (schedule.timezone) return schedule.time ?? null;
  const due = new Date(schedule.dueDate);
  return isEndOfDay(due) ? null : formatLocalTime(due);
}

/** A local Date used only as a calendar widget's wall-clock value. */
export function taskSchedulePickerDate(schedule: TaskSchedule): Date | null {
  if (!schedule.dueDate) return null;
  const due = new Date(schedule.dueDate);
  if (!schedule.timezone) return due;
  const day = zonedTaskDate(due, schedule.timezone);
  const value = new Date(day.year, day.month - 1, day.day);
  if (schedule.time == null) {
    value.setHours(23, 59, 59, 999);
  } else {
    const [hours, minutes] = schedule.time.split(":").map(Number);
    value.setHours(hours, minutes, 0, 0);
  }
  return value;
}

/** Show timed tasks at the same instant; keep date-only tasks on their chosen day. */
export function taskScheduleForDevice(
  schedule: TaskSchedule,
): TaskSchedulePatch {
  const timezone = deviceTimezone();
  if (!schedule.dueDate) return { dueDate: null, time: null, timezone };
  const dueDate = new Date(schedule.dueDate);
  const time = taskScheduleTime(schedule);
  if (!schedule.timezone || schedule.timezone === timezone) {
    return { dueDate, time, timezone };
  }
  if (time === null) {
    return {
      dueDate: taskDueDate(
        zonedTaskDate(dueDate, schedule.timezone),
        null,
        timezone,
      ),
      time: null,
      timezone,
    };
  }
  return { dueDate, time: timeInTimezone(dueDate, timezone), timezone };
}

/** Date-only tasks belong to their selected day, including on devices in another zone. */
export function taskCalendarDate(schedule: TaskSchedule): Date | null {
  if (!schedule.dueDate) return null;
  const dueDate = new Date(schedule.dueDate);
  if (!Number.isFinite(dueDate.getTime())) return null;
  if (schedule.timezone && schedule.time == null)
    return taskSchedulePickerDate(schedule);
  return dueDate;
}

export function taskScheduleFromPicker(
  value: Date | null,
  timezone: string = deviceTimezone(),
  time: string | null = value && !isEndOfDay(value)
    ? formatLocalTime(value)
    : null,
): TaskSchedulePatch {
  return {
    dueDate: value ? taskDueDate(formatLocalDate(value), time, timezone) : null,
    time: value ? time : null,
    timezone,
  };
}

export function changeTaskRecurrence(
  schedule: TaskSchedule,
  recurrence: TaskRecurrence | null,
): TaskScheduleChange {
  if (!schedule.dueDate && recurrence) {
    return {
      ...taskScheduleFromPicker(new Date(), undefined, null),
      recurrence,
    };
  }
  return {
    dueDate: schedule.dueDate ? new Date(schedule.dueDate) : null,
    time: schedule.time ?? null,
    timezone: schedule.timezone ?? null,
    recurrence,
  };
}

/** Editing a clock or zone keeps the scheduled calendar date. */
export function changeTaskSchedule(
  current: TaskSchedule,
  patch: { time?: string | null; timezone?: string | null },
  defaultTimezone = deviceTimezone(),
): TaskSchedulePatch {
  const timezone = patch.timezone ?? current.timezone ?? defaultTimezone;
  const time =
    patch.time === undefined ? taskScheduleTime(current) : patch.time;
  if (!current.dueDate) return { dueDate: null, time: null, timezone };
  const date = zonedTaskDate(
    new Date(current.dueDate),
    current.timezone ?? timezone,
  );
  return { dueDate: taskDueDate(date, time, timezone), time, timezone };
}

export function moveTaskToDate(
  schedule: TaskSchedule,
  date: Date,
): TaskSchedulePatch {
  const localSchedule = taskScheduleForDevice(schedule);
  return taskScheduleFromPicker(
    date,
    localSchedule.timezone,
    localSchedule.time,
  );
}

export function formatTaskSchedule(schedule: TaskSchedule): string | null {
  const value = taskSchedulePickerDate(schedule);
  if (!value) return null;
  const date = formatLocalDate(value);
  const time = taskScheduleTime(schedule);
  return `${date}${time ? ` · ${time}` : ""}`;
}
