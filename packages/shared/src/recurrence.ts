import type { TaskRecurrence } from "./schemas/index.js";

/**
 * Compute the next due date for a recurring task.
 *
 * - **Fluid strategy (default)** — next due is anchored to `now`. Common
 *   "every N days from when I last finished" cadence. A daily task
 *   completed today is due tomorrow regardless of the previous due date.
 * - **Strict strategy** — next due is anchored to `previousDue`. Calendar-
 *   locked cadence (e.g. "every Monday's status report") that should not
 *   slip when the user completes late.
 *
 * Returns `null` when `recurrence.until` is set and the next due would
 * fall beyond it — callers should treat that as "stop recurring" and
 * let the completion stand.
 *
 * Out of scope for v1: `byDay` (specific weekdays) and `count` (max
 * occurrences). Those just fall through to the simple rule-based bump.
 */
export function nextDueFromRecurrence(
  recurrence: TaskRecurrence,
  previousDue: Date | null,
  now: Date,
): Date | null {
  const strategy = recurrence.strategy ?? "fluid";
  const anchor =
    strategy === "strict" && previousDue ? new Date(previousDue) : new Date(now);

  const next = new Date(anchor);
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
  }

  if (recurrence.until) {
    const until = new Date(recurrence.until);
    if (Number.isFinite(until.getTime()) && next.getTime() > until.getTime()) {
      return null;
    }
  }

  return next;
}

/**
 * Walk a recurrence rule from `start` (inclusive) forward in fixed
 * intervals (rule-determined), collecting every occurrence whose date
 * is ≤ `rangeEnd`. Used by the calendar to project a single recurring
 * task across the visible day window.
 *
 * Stops at:
 * - the first occurrence past `rangeEnd`
 * - `recurrence.until` if set
 * - `maxOccurrences` (defaults to 90; covers a 60-day daily task with
 *   margin)
 *
 * Notes:
 * - Always advances by the rule's natural interval (no strict/fluid
 *   distinction here — projection is anchor-locked to `start`).
 * - `byDay` / `count` are not yet honored.
 */
export function expandRecurrenceInRange(
  recurrence: TaskRecurrence,
  start: Date,
  rangeEnd: Date,
  maxOccurrences = 90,
): Date[] {
  const occurrences: Date[] = [];
  const cursor = new Date(start);
  const endMs = rangeEnd.getTime();
  const untilMs = recurrence.until
    ? (() => {
        const u = new Date(recurrence.until);
        return Number.isFinite(u.getTime()) ? u.getTime() : null;
      })()
    : null;

  while (
    cursor.getTime() <= endMs &&
    occurrences.length < maxOccurrences
  ) {
    if (untilMs !== null && cursor.getTime() > untilMs) break;
    occurrences.push(new Date(cursor));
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
    }
  }
  return occurrences;
}
