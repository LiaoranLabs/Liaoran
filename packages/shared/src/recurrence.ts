import { DAY_MS } from "./constants.ts";
import type { TranslationKey } from "./locales/schema";
import type { TaskRecurrence } from "./schemas/index";
import { addDays, startOfDay } from "./util/date.ts";

function intervalStepMs(recurrence: TaskRecurrence): number | null {
  const minutes = recurrence.intervalMinutes;
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return null;
  return Math.round(minutes) * 60_000;
}

// The Hourly picker preset has no schema case of its own — it is the
// canonical minutes-based interval at 60. This module is the single
// home of that convention; clients import these instead of re-encoding
// "60 means hourly".
export const HOURLY_RECURRENCE: TaskRecurrence = {
  rule: "interval",
  intervalMinutes: 60,
  strategy: "fluid",
};

export function isHourlyRecurrence(
  recurrence: TaskRecurrence | null | undefined,
): boolean {
  return (
    recurrence?.rule === "interval" && recurrence.intervalMinutes === 60
  );
}

type RecurrenceIntervalUnit = "minute" | "hour" | "day";

/** Largest clean unit for a custom interval: 1440-multiples read as
 * days, 60-multiples as hours, the rest as minutes. */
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

/** One label formatter for every client surface that renders a task's
 * recurrence — presets map to their fixed keys, custom intervals
 * format as "every N minutes/hours/days" via {count} interpolation. */

/**
 * Dev/test minute presets for exercising the scheduled-dispatch loop
 * without waiting an hour. Same interval encoding as HOURLY_RECURRENCE
 * — this module is the single home of that convention; clients gate
 * VISIBILITY (dev only) themselves.
 */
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
  // The hourly picker preset is stored as interval/60 — read it back
  // under its preset name instead of "every 1 hour".
  if (isHourlyRecurrence(recurrence as TaskRecurrence)) {
    return translate("task.detail.recurrence.hourly");
  }
  const { count, unit } = describeRecurrenceInterval(minutes);
  return translate(RECURRENCE_INTERVAL_UNIT_LABEL_KEYS[unit]).replace(
    "{count}",
    String(count),
  );
}

/**
 * Compute the next due date for a recurring task.
 *
 * Anchor is `previousDue` when present, falling back to `now` only for
 * tasks without a scheduled due date. Completing late should not shift
 * a recurring task to the completion time; it should advance from the
 * date the user originally set.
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
  const anchor = previousDue ? new Date(previousDue) : new Date(now);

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
    case "interval": {
      const stepMs = intervalStepMs(recurrence);
      if (stepMs === null) return null;
      // Skip occurrences that already passed instead of scheduling
      // into the past: a sub-daily task whose run outlasts its own
      // interval would otherwise fire again immediately, forever. The
      // jump is phase-preserving (k whole steps from the anchor), so
      // an on-the-hour cadence stays on the hour.
      const behindMs = now.getTime() - next.getTime();
      const steps = behindMs >= 0 ? Math.floor(behindMs / stepMs) + 1 : 1;
      next.setTime(next.getTime() + steps * stepMs);
      break;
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

/**
 * First occurrence STRICTLY AFTER `now`, walking the rule forward from
 * `anchor` (phase-preserving; the interval rule converges in one step,
 * calendar rules iterate). Returns null when `until` cuts the series
 * off first. Bounded so a corrupt rule can't spin.
 */
export function nextRecurrenceOccurrenceAfter(
  recurrence: TaskRecurrence,
  anchor: Date,
  now: Date,
): Date | null {
  let cursor = new Date(anchor);
  for (let i = 0; i < 1000; i++) {
    const next = nextDueFromRecurrence(recurrence, cursor, now);
    if (next === null) return null;
    if (next.getTime() > now.getTime()) return next;
    cursor = next;
  }
  return null;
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
 *   distinction here — projection is anchor-locked to `start`), except
 *   sub-daily custom intervals, which collapse to one occurrence per
 *   local day (the calendar never shows the same task 24 times).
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
      case "interval": {
        const stepMs = intervalStepMs(recurrence);
        if (stepMs === null) return occurrences;
        if (stepMs >= DAY_MS) {
          cursor.setTime(cursor.getTime() + stepMs);
          break;
        }
        // Sub-daily cadence: the calendar shows ONE occurrence per day,
        // so jump to the first on-grid occurrence of the next local
        // day instead of emitting every repetition.
        const nextDayStart = addDays(startOfDay(cursor), 1);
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
