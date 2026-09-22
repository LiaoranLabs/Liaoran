import {
  changeTaskSchedule,
  TaskTimeSchema,
  TaskTimezoneSchema,
  taskDueDate,
  timeInTimezone,
  zonedTaskDate,
  type TaskSchedule,
  type TaskSchedulePatch,
} from "@liaoran/shared";
import { Type } from "@sinclair/typebox";
import { parseDueDateInput } from "./due-date-input";

export const TaskScheduleInput = {
  time: Type.Optional(
    Type.Union(
      [Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" }), Type.Null()],
      {
        description:
          "Local HH:mm in timezone. Null means date only (automation runs at the start of that day).",
      },
    ),
  ),
  timezone: Type.Optional(
    Type.String({
      description:
        "IANA time zone, e.g. Asia/Shanghai. Inherit the task's zone when available; otherwise UTC. Never guess the user's time zone.",
    }),
  ),
};

interface ScheduleInput {
  dueDate?: string | null;
  time?: string | null;
  timezone?: string;
}

export function parseTaskScheduleInput(
  input: ScheduleInput,
  current: TaskSchedule = {},
): { ok: true; schedule: TaskSchedulePatch } | { ok: false; error: string } {
  const zoneResult = TaskTimezoneSchema.safeParse(
    input.timezone ?? current.timezone ?? "UTC",
  );
  const timeResult = TaskTimeSchema.nullable().optional().safeParse(input.time);
  if (!zoneResult.success || !timeResult.success) {
    return {
      ok: false,
      error: "Invalid time or timezone. Use HH:mm and an IANA time zone.",
    };
  }
  const timezone = zoneResult.data;
  if (input.dueDate === null) {
    return { ok: true, schedule: { dueDate: null, time: null, timezone } };
  }
  if (input.dueDate === undefined) {
    if (!current.dueDate && input.time != null) {
      return { ok: false, error: "Set a dueDate before setting time." };
    }
    return { ok: true, schedule: changeTaskSchedule(current, input, "UTC") };
  }
  const parsed = parseDueDateInput(input.dueDate);
  if (!parsed.ok) return parsed;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate);
  const date = dateOnly
    ? input.dueDate
    : zonedTaskDate(parsed.date, timezone).toString();
  let time: string | null = dateOnly
    ? null
    : timeInTimezone(parsed.date, timezone);
  if (input.time !== undefined) time = input.time;
  const dueDate =
    dateOnly || input.time !== undefined
      ? taskDueDate(date, time, timezone)
      : parsed.date;
  return { ok: true, schedule: { dueDate, time, timezone } };
}
