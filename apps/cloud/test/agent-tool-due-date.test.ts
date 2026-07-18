import { describe, expect, it } from "vitest";

import { parseDueDateInput } from "../src/lib/agent-tools/due-date-input";

describe("agent tool due date input", () => {
  it("emits the end-of-day sentinel for date-only values", () => {
    const result = parseDueDateInput("2026-08-01");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.date.getHours()).toBe(23);
      expect(result.date.getMinutes()).toBe(59);
      expect(result.date.getSeconds()).toBe(59);
      expect(result.date.getMilliseconds()).toBe(999);
    }
  });

  it("accepts datetimes with an explicit UTC offset", () => {
    const plus8 = parseDueDateInput("2026-08-01T08:00:00+08:00");
    expect(plus8.ok).toBe(true);
    if (plus8.ok) {
      expect(plus8.date.toISOString()).toBe("2026-08-01T00:00:00.000Z");
    }
    const zulu = parseDueDateInput("2026-08-01T08:00:00Z");
    expect(zulu.ok).toBe(true);
    if (zulu.ok) {
      expect(zulu.date.toISOString()).toBe("2026-08-01T08:00:00.000Z");
    }
  });

  it("rejects datetimes without an offset — the server has no user timezone", () => {
    const result = parseDueDateInput("2026-08-01T08:00:00");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("UTC offset");
    }
  });

  it("rejects garbage", () => {
    expect(parseDueDateInput("tomorrow").ok).toBe(false);
    expect(parseDueDateInput("2026-99-99T08:00:00Z").ok).toBe(false);
  });
});
