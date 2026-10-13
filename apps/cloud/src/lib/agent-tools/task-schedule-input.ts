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
        "IANA time zone, e.g. Asia/Shanghai. Defaults to the task's zone, otherwise the user's. Set it only when the user names a different zone.",
    }),
  ),
};

interface ScheduleInput {
  dueDate?: string | null;
  time?: string | null;
  timezone?: string;
}

export interface TaskScheduleContext {
  now?: Date;
  defaultTimezone?: string | null;
}

export function parseTaskScheduleInput(
  input: ScheduleInput,
  current: TaskSchedule = {},
  context: TaskScheduleContext = {},
): { ok: true; schedule: TaskSchedulePatch } | { ok: false; error: string } {
  const zoneResult = TaskTimezoneSchema.safeParse(
    input.timezone ?? current.timezone ?? context.defaultTimezone ?? "UTC",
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
    return {
      ok: true,
      schedule: changeTaskSchedule(current, input, timezone),
    };
  }
  const parsed = parseDueDateInput(input.dueDate, {
    now: context.now ?? new Date(),
    timezone,
  });
  if (!parsed.ok) return parsed;
  const value = parsed.value;
  if (value.kind === "instant" && input.time === undefined) {
    return {
      ok: true,
      schedule: {
        dueDate: value.date,
        time: timeInTimezone(value.date, timezone),
        timezone,
      },
    };
  }
  const date =
    value.kind === "local"
      ? value.date
      : zonedTaskDate(value.date, timezone).toString();
  const time =
    input.time !== undefined
      ? input.time
      : value.kind === "local"
        ? value.time
        : null;
  return {
    ok: true,
    schedule: { dueDate: taskDueDate(date, time, timezone), time, timezone },
  };
}

export function describeTaskSchedule(schedule: TaskSchedule): string | null {
  if (!schedule.dueDate) return null;
  const timezone = schedule.timezone ?? "UTC";
  const date = zonedTaskDate(new Date(schedule.dueDate), timezone).toString();
  return schedule.time
    ? `${date} ${schedule.time} (${timezone})`
    : `${date} (${timezone})`;
}
