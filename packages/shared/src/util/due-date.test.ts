import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { formatDueDate } from "./due-date.ts";

describe("formatDueDate", () => {
  it("includes the time for due dates with an explicit time", () => {
    const label = formatDueDate(
      new Date(2026, 4, 19, 9, 30),
      new Date(2026, 4, 19, 8, 0),
    );

    assert.match(label, /^Today\b/);
    assert.match(label, /9:30/);
  });

  it("keeps date-only sentinel dates as date labels", () => {
    const label = formatDueDate(
      new Date(2026, 4, 19, 23, 59, 59, 999),
      new Date(2026, 4, 19, 8, 0),
    );

    assert.equal(label, "Today");
  });
});
