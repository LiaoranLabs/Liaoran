import type { TaskRecurrence } from "./schemas/index.js";

/**
 * Compute the next due date for a recurring task.
 *
 * - **Fluid strategy (default)** — anchor is `max(now, previousDue)`.
 *   Late completion catches up from now (don't keep stacking up missed
 *   instances); early completion preserves cadence (a daily task due
 *   Friday, completed Wednesday, next becomes Saturday — not Thursday).
 * - **Strict strategy** — anchor is `previousDue` (falls back to now if
 *   missing). Calendar-locked cadence (e.g. "every Monday's status
 *   report") that should not shift even when the user completes early.
 *
 * Returns `null` when `recurrence.until` is set and the next due would
 * fall beyond it — callers treat that as "stop recurring" and let the
 * completion stand.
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
  let anchor: Date;
  if (strategy === "strict") {
    anchor = previousDue ? new Date(previousDue) : new Date(now);
  } else {
    // Fluid: max(now, previousDue). Early completion preserves the
    // schedule; late completion catches up from now.
    anchor =
      previousDue && previousDue.getTime() > now.getTime()
        ? new Date(previousDue)
        : new Date(now);
  }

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
