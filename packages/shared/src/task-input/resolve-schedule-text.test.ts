import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveScheduleText } from "./resolve-schedule-text.ts";

const now = new Date("2026-10-10T20:30:00Z");

describe("resolveScheduleText", () => {
  it("resolves relative English dates in the user's timezone", () => {
    assert.deepEqual(
      resolveScheduleText("tomorrow 3pm", { now, timezone: "Asia/Shanghai" }),
      { date: "2026-10-12", time: "15:00" },
    );
    assert.deepEqual(
      resolveScheduleText("tomorrow 3pm", {
        now,
        timezone: "America/Los_Angeles",
      }),
      { date: "2026-10-11", time: "15:00" },
    );
  });

  it("resolves Chinese expressions against the local day", () => {
    assert.deepEqual(
      resolveScheduleText("明天下午3点", { now, timezone: "Asia/Shanghai" }),
      { date: "2026-10-12", time: "15:00" },
    );
    assert.deepEqual(
      resolveScheduleText("今晚9点", { now, timezone: "Asia/Shanghai" }),
      { date: "2026-10-11", time: "21:00" },
    );
  });

  it("returns a date without time when no clock time is given", () => {
    assert.deepEqual(
      resolveScheduleText("next friday", {
        now,
        timezone: "America/Los_Angeles",
      }),
      { date: "2026-10-16", time: null },
    );
  });

  it("moves a passed clock time forward and handles DST", () => {
    assert.deepEqual(
      resolveScheduleText("3am", { now, timezone: "Asia/Shanghai" }),
      { date: "2026-10-12", time: "03:00" },
    );
    assert.deepEqual(
      resolveScheduleText("tomorrow 9am", {
        now: new Date("2026-11-01T06:00:00Z"),
        timezone: "America/New_York",
      }),
      { date: "2026-11-02", time: "09:00" },
    );
  });

  it("returns null for text without a date", () => {
    assert.equal(
      resolveScheduleText("buy milk", { now, timezone: "Asia/Shanghai" }),
      null,
    );
    assert.equal(resolveScheduleText("  ", { now, timezone: "UTC" }), null);
  });
});
