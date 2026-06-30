import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { formatDueDate } from "./due-date.ts";

describe("formatDueDate", () => {
  it("includes the time for due dates with an explicit time", () => {
    const label = formatDueDate(
      new Date(2026, 4, 19, 9, 30),
      new Date(2026, 4, 19, 8, 0),
    );

    assert.equal(label, "2026-05-19 09:30");
  });

  it("keeps date-only sentinel dates as date labels", () => {
    const label = formatDueDate(
      new Date(2026, 4, 19, 23, 59, 59, 999),
      new Date(2026, 4, 19, 8, 0),
    );

    assert.equal(label, "2026-05-19");
  });

  it("uses fixed dates even when a locale is provided", () => {
    const label = formatDueDate(new Date(2026, 4, 19, 9, 30), {
      locale: "zh-CN",
      now: new Date(2026, 4, 19, 8, 0),
    });

    assert.equal(label, "2026-05-19 09:30");
    assert.doesNotMatch(label, /Today/);
  });

  it("uses fixed absolute date labels", () => {
    const label = formatDueDate(new Date(2030, 0, 15, 9, 30), {
      locale: "zh-CN",
      now: new Date(2026, 4, 19, 8, 0),
    });

    assert.equal(label, "2030-01-15 09:30");
    assert.doesNotMatch(label, /Jan/);
  });
});
