import {
  expandRecurrenceInRange,
  nextDueFromRecurrence,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";

const now = new Date("2026-05-15T12:00:00Z");

describe("nextDueFromRecurrence", () => {
  it("daily fluid advances from previousDue when previousDue is past", () => {
    const next = nextDueFromRecurrence(
      { rule: "daily", strategy: "fluid" },
      new Date("2026-01-01T00:00:00Z"), // very stale
      now,
    );
    expect(next?.toISOString()).toBe("2026-01-02T00:00:00.000Z");
  });

  it("daily fluid preserves cadence when previousDue is in the future", () => {
    // User completes early. Next due should be previousDue + 1 day,
    // not now + 1 day — otherwise the cadence would lurch backwards.
    const next = nextDueFromRecurrence(
      { rule: "daily", strategy: "fluid" },
      new Date("2026-05-20T08:00:00Z"),
      now,
    );
    expect(next?.toISOString()).toBe("2026-05-21T08:00:00.000Z");
  });

  it("daily strict anchors to previousDue", () => {
    const next = nextDueFromRecurrence(
      { rule: "daily", strategy: "strict" },
      new Date("2026-05-10T08:00:00Z"),
      now,
    );
    expect(next?.toISOString()).toBe("2026-05-11T08:00:00.000Z");
  });

  it("weekly fluid bumps 7 days from now", () => {
    const next = nextDueFromRecurrence(
      { rule: "weekly", strategy: "fluid" },
      null,
      now,
    );
    expect(next?.toISOString()).toBe("2026-05-22T12:00:00.000Z");
  });

  it("monthly fluid bumps a month", () => {
    const next = nextDueFromRecurrence(
      { rule: "monthly", strategy: "fluid" },
      null,
      now,
    );
    expect(next?.toISOString()).toBe("2026-06-15T12:00:00.000Z");
  });

  it("yearly fluid bumps a year", () => {
    const next = nextDueFromRecurrence(
      { rule: "yearly", strategy: "fluid" },
      null,
      now,
    );
    expect(next?.toISOString()).toBe("2027-05-15T12:00:00.000Z");
  });

  it("strict falls back to now when previousDue is null", () => {
    const next = nextDueFromRecurrence(
      { rule: "daily", strategy: "strict" },
      null,
      now,
    );
    expect(next?.toISOString()).toBe("2026-05-16T12:00:00.000Z");
  });

  it("returns null when next due would pass `until`", () => {
    const next = nextDueFromRecurrence(
      { rule: "daily", strategy: "fluid", until: "2026-05-15" },
      null,
      now,
    );
    expect(next).toBeNull();
  });

  it("continues recurring when `until` is in the future", () => {
    const next = nextDueFromRecurrence(
      { rule: "daily", strategy: "fluid", until: "2027-01-01" },
      null,
      now,
    );
    expect(next?.toISOString()).toBe("2026-05-16T12:00:00.000Z");
  });
});

describe("expandRecurrenceInRange", () => {
  it("daily projects every day within the range", () => {
    const out = expandRecurrenceInRange(
      { rule: "daily", strategy: "fluid" },
      new Date("2026-05-15T00:00:00Z"),
      new Date("2026-05-18T00:00:00Z"),
    );
    expect(out.map((d) => d.toISOString())).toEqual([
      "2026-05-15T00:00:00.000Z",
      "2026-05-16T00:00:00.000Z",
      "2026-05-17T00:00:00.000Z",
      "2026-05-18T00:00:00.000Z",
    ]);
  });

  it("weekly steps 7 days, including the start", () => {
    const out = expandRecurrenceInRange(
      { rule: "weekly", strategy: "fluid" },
      new Date("2026-05-15T00:00:00Z"),
      new Date("2026-06-15T00:00:00Z"),
    );
    expect(out.length).toBe(5);
    expect(out[0].toISOString()).toBe("2026-05-15T00:00:00.000Z");
    expect(out[1].toISOString()).toBe("2026-05-22T00:00:00.000Z");
    expect(out[4].toISOString()).toBe("2026-06-12T00:00:00.000Z");
  });

  it("respects `until` and stops projecting past it", () => {
    const out = expandRecurrenceInRange(
      { rule: "daily", strategy: "fluid", until: "2026-05-17" },
      new Date("2026-05-15T00:00:00Z"),
      new Date("2026-05-30T00:00:00Z"),
    );
    expect(out.map((d) => d.toISOString())).toEqual([
      "2026-05-15T00:00:00.000Z",
      "2026-05-16T00:00:00.000Z",
      "2026-05-17T00:00:00.000Z",
    ]);
  });

  it("respects maxOccurrences cap", () => {
    const out = expandRecurrenceInRange(
      { rule: "daily", strategy: "fluid" },
      new Date("2026-05-15T00:00:00Z"),
      new Date("2099-01-01T00:00:00Z"),
      5,
    );
    expect(out.length).toBe(5);
  });
});
