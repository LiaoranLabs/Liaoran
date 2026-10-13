import { resolveScheduleText } from "@liaoran/shared/task-input/resolve-schedule-text";
import { parseDateOrNull } from "@liaoran/shared/util/date";
import { z } from "zod";

const LOCAL_DATE =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/;
const OFFSET_DATETIME = /^\d{4}-\d{2}-\d{2}T.+(?:[zZ]|[+-]\d{2}:\d{2})$/;

export const DUE_DATE_INPUT_DESCRIPTION =
  'When it is due, read in the task\'s time zone (otherwise the user\'s): a phrase like "tomorrow 15:00", "next friday", "明天下午3点", a YYYY-MM-DD date, or an ISO datetime (UTC offset optional). The result echoes the resolved local time — check it matches what the user meant. When the task is assigned to an agent this is a schedule: a run starts automatically at the datetime, or at the start of the due day for a date-only value — use it to schedule yourself follow-up work.';

export type DueDateValue =
  | { kind: "local"; date: string; time: string | null }
  | { kind: "instant"; date: Date };

export function parseDueDateInput(
  raw: string,
  context: { now: Date; timezone: string },
): { ok: true; value: DueDateValue } | { ok: false; error: string } {
  const input = raw.trim();
  const local = LOCAL_DATE.exec(input);
  if (local) {
    const [, date, time = null] = local;
    if (!z.iso.date().safeParse(date).success || (time && time > "23:59"))
      return { ok: false, error: `Invalid dueDate "${raw}".` };
    return { ok: true, value: { kind: "local", date, time } };
  }
  if (OFFSET_DATETIME.test(input)) {
    const date = parseDateOrNull(input);
    return date
      ? { ok: true, value: { kind: "instant", date } }
      : { ok: false, error: `Invalid dueDate "${raw}".` };
  }
  const resolved = resolveScheduleText(input, context);
  if (!resolved) {
    return {
      ok: false,
      error: `Could not understand dueDate "${raw}". Use a YYYY-MM-DD date, an ISO datetime, or a phrase like "tomorrow 15:00".`,
    };
  }
  return { ok: true, value: { kind: "local", ...resolved } };
}
