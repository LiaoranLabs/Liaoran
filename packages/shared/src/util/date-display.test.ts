import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  formatDateFieldValue,
  formatDatePickerChip,
  formatDatePickerRowValue,
  formatTaskDatePickerChip,
  formatTaskDatePickerTime,
} from "./date-display.ts";

const NOW = new Date(2026, 4, 29, 8, 0);

describe("date-display", () => {
  it("formats the dot-separated chip with fixed date and 24h time", () => {
    const label = formatTaskDatePickerChip(
      new Date(2030, 0, 15, 9, 30),
      "zh-CN",
      NOW,
    );

    assert.equal(label, "2030-01-15 · 09:30");
    assert.doesNotMatch(label, /AM|PM/);
  });

  it("keeps end-of-day values date-only (dot chip)", () => {
    const label = formatTaskDatePickerChip(
      new Date(2026, 4, 29, 23, 59, 59, 999),
      "zh-CN",
      NOW,
    );

    assert.equal(label, "2026-05-29");
  });

  it("includes fixed date and time in the row value", () => {
    const label = formatDatePickerRowValue(
      new Date(2026, 4, 29, 9, 30),
      "zh-CN",
      NOW,
    );

    assert.equal(label, "2026-05-29 · 09:30");
    assert.doesNotMatch(label, /Fri|May|AM|PM/);
  });

  it("formats time only with two-digit minutes", () => {
    assert.match(
      formatTaskDatePickerTime(new Date(2026, 4, 29, 9, 5), "en-US"),
      /09:05/,
    );
  });

  it("formats the combined chip with fixed date and 24h time", () => {
    const label = formatDatePickerChip(
      new Date(2030, 0, 15, 9, 30),
      "zh-CN",
      NOW,
    );

    assert.equal(label, "2030-01-15 09:30");
    assert.doesNotMatch(label, /Jan|AM|PM/);
  });

  it("keeps end-of-day values date-only (field value)", () => {
    const label = formatDateFieldValue(
      new Date(2026, 4, 29, 23, 59, 59, 999),
      "zh-CN",
      NOW,
    );

    assert.equal(label, "2026-05-29");
  });
});
