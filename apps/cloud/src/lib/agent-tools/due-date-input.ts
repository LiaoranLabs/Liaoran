import { endOfDay, parseDateOrNull } from "@liaoran/shared/util/date";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Tool description shared by task_create / task_update so the two
 * never drift on the scheduling contract. */
export const DUE_DATE_INPUT_DESCRIPTION =
  "ISO date (YYYY-MM-DD) or an ISO datetime WITH a UTC offset (e.g. 2026-07-19T08:00:00+08:00). When the task is assigned to an agent this is a schedule: a run starts automatically at the datetime, or at the start of the due day for a date-only value — use it to schedule yourself follow-up work.";

/** Parse a tool-supplied due date. Date-only becomes the end-of-day
 * sentinel (the one canonical date-only shape); datetimes must carry
 * an explicit offset so the stored instant is unambiguous — the
 * server has no user timezone. */
export function parseDueDateInput(
  raw: string,
): { ok: true; date: Date } | { ok: false; error: string } {
  if (DATE_ONLY.test(raw)) {
    // Canonical date-only shape: the shared end-of-day sentinel (same
    // constructor as the pickers), which the reminder machinery
    // recognizes without any timezone guessing.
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
