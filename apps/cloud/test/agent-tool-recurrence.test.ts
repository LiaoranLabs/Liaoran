import { describe, expect, it } from "vitest";

import {
  MIN_RECURRENCE_INTERVAL_MINUTES,
  parseRecurrenceInput,
} from "../src/lib/agent-tools/recurrence-input";

describe("agent tool recurrence input", () => {
  it("accepts presets and normalizes to fluid strategy", () => {
    const result = parseRecurrenceInput({ rule: "daily" });
    expect(result).toEqual({
      ok: true,
      recurrence: { rule: "daily", strategy: "fluid" },
    });
  });

  it("accepts a custom interval at or above the floor", () => {
    const result = parseRecurrenceInput({
      rule: "interval",
      intervalMinutes: 120,
    });
    expect(result).toEqual({
      ok: true,
      recurrence: { rule: "interval", intervalMinutes: 120, strategy: "fluid" },
    });
  });

  it("rejects intervals below the floor or missing", () => {
    expect(
      parseRecurrenceInput({
        rule: "interval",
        intervalMinutes: MIN_RECURRENCE_INTERVAL_MINUTES - 1,
      }).ok,
    ).toBe(false);
    expect(parseRecurrenceInput({ rule: "interval" }).ok).toBe(false);
  });

  it("rejects intervalMinutes on preset rules", () => {
    expect(
      parseRecurrenceInput({ rule: "weekly", intervalMinutes: 30 }).ok,
    ).toBe(false);
  });

  it("passes until through", () => {
    const result = parseRecurrenceInput({
      rule: "interval",
      intervalMinutes: 60,
      until: "2026-09-01",
    });
    expect(result.ok && result.recurrence.until).toBe("2026-09-01");
  });
});
