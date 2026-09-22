import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createBillingFormatters, formatBillingPeriod } from "./format.ts";

describe("billing credit display", () => {
  it("preserves settlement precision for backoffice while retaining the default display", () => {
    const detailed = createBillingFormatters("en-US", {
      creditFractionDigits: 4,
    });
    assert.equal(detailed.credits(0.095362), "9.5362 Credits");
    assert.equal(detailed.credits(0.000067), "0.0067 Credits");
    assert.equal(detailed.credits(0.000001), "0.0001 Credits");
    assert.equal(detailed.credits(0), "0 Credits");
    assert.equal(detailed.credits(3), "300 Credits");
    assert.equal(
      createBillingFormatters("en-US").credits(0.095362),
      "10 Credits",
    );
  });
});

const formatters = {
  date: (value: string) => `date:${value.slice(0, 10)}`,
  dateTime: (value: string) => `datetime:${value}`,
};

describe("billing period display", () => {
  it("shows times for same-date billing periods", () => {
    const period = formatBillingPeriod(
      {
        currentPeriodStart: "2026-06-11T01:29:51Z",
        currentPeriodEnd: "2026-06-11T01:34:51Z",
      },
      formatters,
    );

    assert.deepEqual(period, {
      start: "datetime:2026-06-11T01:29:51Z",
      end: "datetime:2026-06-11T01:34:51Z",
    });
  });

  it("keeps normal multi-day billing periods date-only", () => {
    const period = formatBillingPeriod(
      {
        currentPeriodStart: "2026-06-11T01:29:51Z",
        currentPeriodEnd: "2026-07-11T01:29:51Z",
      },
      formatters,
    );

    assert.deepEqual(period, {
      start: "date:2026-06-11",
      end: "date:2026-07-11",
    });
  });
});
