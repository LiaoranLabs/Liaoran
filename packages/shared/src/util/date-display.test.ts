import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  formatDateFieldValue,
  formatDatePickerChip,
  formatRelativeTime,
  formatTaskDatePickerChip,
  formatTaskDatePickerTime,
  getRelativeTimeRefreshDelay,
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

  it("formats deterministic future relative times in English and Chinese", () => {
    const target = new Date(NOW.getTime() + 3 * 60 * 60 * 1000);

    assert.equal(formatRelativeTime(target, "en", NOW), "in 3 hours");
    assert.equal(formatRelativeTime(target, "zh-CN", NOW), "3小时后");
  });

  it("formats deterministic relative times in the past", () => {
    const target = new Date(NOW.getTime() - 15 * 60 * 1000);

    assert.equal(formatRelativeTime(target, "en", NOW), "15 minutes ago");
    assert.equal(formatRelativeTime(target, "zh-CN", NOW), "15分钟前");
  });

  it("refreshes minutely only while less than one hour from the target", () => {
    assert.equal(
      getRelativeTimeRefreshDelay(
        new Date(NOW.getTime() + 60 * 60 * 1000 - 1),
        NOW,
      ),
      60_000,
    );
    assert.equal(
      getRelativeTimeRefreshDelay(
        new Date(NOW.getTime() + 60 * 60 * 1000),
        NOW,
      ),
      3_600_000,
    );
    assert.equal(
      getRelativeTimeRefreshDelay(
        new Date(NOW.getTime() - 60 * 60 * 1000 + 1),
        NOW,
      ),
      60_000,
    );
    assert.equal(
      getRelativeTimeRefreshDelay(
        new Date(NOW.getTime() - 60 * 60 * 1000),
        NOW,
      ),
      3_600_000,
    );
  });
});
