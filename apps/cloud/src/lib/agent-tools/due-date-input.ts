import { z } from "zod";
import { endOfDay, parseDateOrNull } from "@liaoran/shared/util/date";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const DUE_DATE_INPUT_DESCRIPTION =
  "ISO date (YYYY-MM-DD) or an ISO datetime WITH a UTC offset (e.g. 2026-07-19T08:00:00+08:00). When the task is assigned to an agent this is a schedule: a run starts automatically at the datetime, or at the start of the due day for a date-only value — use it to schedule yourself follow-up work.";

export function parseDueDateInput(
  raw: string,
): { ok: true; date: Date } | { ok: false; error: string } {
  if (DATE_ONLY.test(raw)) {
    if (!z.iso.date().safeParse(raw).success)
      return { ok: false, error: `Invalid dueDate "${raw}".` };
    return { ok: true, date: endOfDay(new Date(`${raw}T00:00:00`)) };
  }
  if (!/[zZ]$|[+-]\d{2}:\d{2}$/.test(raw)) {
    return {
      ok: false,
      error: `Invalid dueDate "${raw}": a datetime must include a UTC offset (e.g. 2026-07-19T08:00:00+08:00) or be a plain YYYY-MM-DD date.`,
    };
  }
  const date = parseDateOrNull(raw);
  if (!date) {
    return { ok: false, error: `Invalid dueDate "${raw}".` };
  }
  return { ok: true, date };
}
