import type { TaskRecurrence } from "@liaoran/shared";
import { Type, type Static } from "@sinclair/typebox";

// Floor for custom intervals: bounds the auto-run volume a single
// recurring agent task can generate (96/day at 15min) and keeps a
// mistyped "every 1 minute" from burning the daily dispatch cap.
export const MIN_RECURRENCE_INTERVAL_MINUTES = 15;

export const RecurrenceInput = Type.Object({
  rule: Type.Union(
    [
      Type.Literal("daily"),
      Type.Literal("weekly"),
      Type.Literal("monthly"),
      Type.Literal("yearly"),
      Type.Literal("interval"),
    ],
    {
      description:
        "Repeat rule. 'interval' repeats every intervalMinutes minutes — use it for custom cadences (e.g. an every-2-hours monitor you schedule for yourself).",
    },
  ),
  intervalMinutes: Type.Optional(
    Type.Number({
      description: `Required when rule='interval': repeat every N minutes (minimum ${MIN_RECURRENCE_INTERVAL_MINUTES}). "Every 2 hours" is 120.`,
    }),
  ),
  until: Type.Optional(
    Type.String({
      description: "Stop repeating after this ISO date/datetime.",
    }),
  ),
});

export type RecurrenceInputValue = Static<typeof RecurrenceInput>;

export function parseRecurrenceInput(
  raw: RecurrenceInputValue,
): { ok: true; recurrence: TaskRecurrence } | { ok: false; error: string } {
  if (raw.rule === "interval") {
    const minutes = raw.intervalMinutes;
    if (
      !minutes ||
      !Number.isInteger(minutes) ||
      minutes < MIN_RECURRENCE_INTERVAL_MINUTES
    ) {
      return {
        ok: false,
        error: `Invalid recurrence: rule='interval' needs an integer intervalMinutes >= ${MIN_RECURRENCE_INTERVAL_MINUTES}.`,
      };
    }
    return {
      ok: true,
      recurrence: {
        rule: "interval",
        intervalMinutes: minutes,
        strategy: "fluid",
        ...(raw.until ? { until: raw.until } : {}),
      },
    };
  }
  if (raw.intervalMinutes !== undefined) {
    return {
      ok: false,
      error: "Invalid recurrence: intervalMinutes only applies to rule='interval'.",
    };
  }
  return {
    ok: true,
    recurrence: {
      rule: raw.rule,
      strategy: "fluid",
      ...(raw.until ? { until: raw.until } : {}),
    },
  };
}
