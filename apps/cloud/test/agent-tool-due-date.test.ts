import { describe, expect, it } from "vitest";

import { parseDueDateInput } from "../src/lib/agent-tools/due-date-input";

const context = {
  now: new Date("2026-10-10T20:30:00Z"),
  timezone: "Asia/Shanghai",
};

describe("agent tool due date input", () => {
  it("keeps date-only and offsetless datetimes as local values", () => {
    expect(parseDueDateInput("2026-08-01", context)).toEqual({
      ok: true,
      value: { kind: "local", date: "2026-08-01", time: null },
    });
    expect(parseDueDateInput("2026-08-01T08:30:00", context)).toEqual({
      ok: true,
      value: { kind: "local", date: "2026-08-01", time: "08:30" },
    });
  });

  it("keeps datetimes with an explicit UTC offset as instants", () => {
    expect(parseDueDateInput("2026-08-01T08:00:00+08:00", context)).toEqual({
      ok: true,
      value: { kind: "instant", date: new Date("2026-08-01T00:00:00Z") },
    });
    expect(parseDueDateInput("2026-08-01T08:00:00Z", context)).toEqual({
      ok: true,
      value: { kind: "instant", date: new Date("2026-08-01T08:00:00Z") },
    });
  });

  it("resolves natural language in the user's timezone", () => {
    expect(parseDueDateInput("tomorrow 3pm", context)).toEqual({
      ok: true,
      value: { kind: "local", date: "2026-10-12", time: "15:00" },
    });
    expect(parseDueDateInput("明天下午3点", context)).toEqual({
      ok: true,
      value: { kind: "local", date: "2026-10-12", time: "15:00" },
    });
  });

  it("rejects text without a date and invalid calendar values", () => {
    const result = parseDueDateInput("buy milk", context);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("tomorrow 15:00");
    expect(parseDueDateInput("2026-99-99T08:00:00Z", context).ok).toBe(false);
    expect(parseDueDateInput("2026-02-30", context).ok).toBe(false);
  });
});
