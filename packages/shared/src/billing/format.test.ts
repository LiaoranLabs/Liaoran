import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatBillingPeriod } from "./format.ts";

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
