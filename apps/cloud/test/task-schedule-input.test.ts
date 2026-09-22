import { describe, expect, it } from "vitest";
import { parseTaskScheduleInput } from "../src/lib/agent-tools/task-schedule-input";

describe("agent task schedule input", () => {
  it("resolves date-only and explicit midnight in the requested zone", () => {
    expect(
      parseTaskScheduleInput({
        dueDate: "2026-09-24",
        timezone: "Asia/Shanghai",
      }),
    ).toEqual({
      ok: true,
      schedule: {
        dueDate: new Date("2026-09-24T15:59:59.999Z"),
        time: null,
        timezone: "Asia/Shanghai",
      },
    });
    expect(
      parseTaskScheduleInput({
        dueDate: "2026-09-24",
        time: "00:00",
        timezone: "Asia/Shanghai",
      }),
    ).toEqual({
      ok: true,
      schedule: {
        dueDate: new Date("2026-09-23T16:00:00Z"),
        time: "00:00",
        timezone: "Asia/Shanghai",
      },
    });
  });

  it("inherits an existing zone and changes a clock or zone while retaining its calendar date", () => {
    const current = {
      dueDate: new Date("2026-09-24T01:00:00Z"),
      time: "09:00",
      timezone: "Asia/Shanghai",
    };
    expect(parseTaskScheduleInput({ time: "10:00" }, current)).toEqual({
      ok: true,
      schedule: {
        ...current,
        dueDate: new Date("2026-09-24T02:00:00Z"),
        time: "10:00",
      },
    });
    expect(
      parseTaskScheduleInput({ timezone: "America/New_York" }, current),
    ).toEqual({
      ok: true,
      schedule: {
        ...current,
        dueDate: new Date("2026-09-24T13:00:00Z"),
        timezone: "America/New_York",
      },
    });
  });

  it("preserves an offset datetime's instant and rejects malformed schedule fields", () => {
    expect(
      parseTaskScheduleInput({ dueDate: "2026-09-24T09:00:12+08:00" }),
    ).toEqual({
      ok: true,
      schedule: {
        dueDate: new Date("2026-09-24T01:00:12Z"),
        time: "01:00",
        timezone: "UTC",
      },
    });
    const zoned = parseTaskScheduleInput({
      dueDate: "2026-09-24T09:00:12+08:00",
      timezone: "Asia/Shanghai",
    });
    expect(zoned).toEqual({
      ok: true,
      schedule: {
        dueDate: new Date("2026-09-24T01:00:12Z"),
        time: "09:00",
        timezone: "Asia/Shanghai",
      },
    });
    for (const input of [
      { dueDate: "2026-02-30" },
      { timezone: "no/such-zone" },
      { time: "24:00" },
      { time: "09:00" },
    ])
      expect(parseTaskScheduleInput(input).ok).toBe(false);
  });
});
