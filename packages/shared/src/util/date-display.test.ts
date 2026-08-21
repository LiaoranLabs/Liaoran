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

/** Runs `fn` with the named Intl formatters removed, then restores them. */
function withoutIntlFormatters(
  names: Array<"RelativeTimeFormat" | "DateTimeFormat">,
  fn: () => void,
): void {
  const saved = names.map((name) => {
    const descriptor = Object.getOwnPropertyDescriptor(Intl, name);
    assert.ok(descriptor);
    Object.defineProperty(Intl, name, { configurable: true, value: undefined });
    return { name, descriptor };
  });
  try {
    fn();
  } finally {
    for (const { name, descriptor } of saved) {
      Object.defineProperty(Intl, name, descriptor);
    }
  }
}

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

  it("uses locale-aware absolute time when RelativeTimeFormat is unavailable", () => {
    const future = new Date(NOW.getTime() + 3 * 60 * 60 * 1000);
    const expected = new Intl.DateTimeFormat("fr-FR", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(future);

    withoutIntlFormatters(["RelativeTimeFormat"], () => {
      assert.equal(formatRelativeTime(future, "fr-FR", NOW), expected);
      assert.equal(
        formatRelativeTime(future, "zz-ZZ", NOW),
        "2026-05-29 11:00",
      );
    });
  });

  it("uses a fixed locale-neutral time when Intl formatting is unavailable", () => {
    withoutIntlFormatters(["RelativeTimeFormat", "DateTimeFormat"], () => {
      assert.equal(
        formatRelativeTime(new Date(2026, 4, 29, 11, 0), "fr-FR", NOW),
        "2026-05-29 11:00",
      );
    });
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
