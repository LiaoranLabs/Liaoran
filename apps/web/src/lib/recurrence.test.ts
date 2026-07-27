import {
  expandRecurrenceInRange,
  nextDueFromRecurrence,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";

const now = new Date("2026-05-15T12:00:00Z");

function localDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes()),
  ].join("-");
}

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

describe("interval recurrence", () => {
  it("advances by intervalMinutes from the previous due", () => {
    const next = nextDueFromRecurrence(
      { rule: "interval", intervalMinutes: 120, strategy: "fluid" },
      new Date("2026-05-15T11:00:00Z"),
      now,
    );
    // 11:00 anchor is behind now (12:00); phase-preserving jump lands
    // on the first future occurrence of the 2h grid: 13:00.
    expect(next?.toISOString()).toBe("2026-05-15T13:00:00.000Z");
  });

  it("advances one step when the previous due is in the future", () => {
    const next = nextDueFromRecurrence(
      { rule: "interval", intervalMinutes: 30, strategy: "fluid" },
      new Date("2026-05-15T12:10:00Z"),
      now,
    );
    expect(next?.toISOString()).toBe("2026-05-15T12:40:00.000Z");
  });

  it("skips missed occurrences instead of scheduling into the past", () => {
    const next = nextDueFromRecurrence(
      { rule: "interval", intervalMinutes: 15, strategy: "fluid" },
      new Date("2026-05-15T08:00:00Z"),
      now,
    );
    expect(next && next.getTime() > now.getTime()).toBe(true);
    // Still on the :00/:15/:30/:45 grid anchored at 08:00.
    expect(next?.toISOString()).toBe("2026-05-15T12:15:00.000Z");
  });

  it("stops recurring without a valid intervalMinutes", () => {
    expect(
      nextDueFromRecurrence(
        { rule: "interval", strategy: "fluid" },
        new Date("2026-05-15T11:00:00Z"),
        now,
      ),
    ).toBeNull();
  });

  it("honors until", () => {
    expect(
      nextDueFromRecurrence(
        {
          rule: "interval",
          intervalMinutes: 60,
          strategy: "fluid",
          until: "2026-05-15T12:30:00Z",
        },
        new Date("2026-05-15T12:15:00Z"),
        now,
      ),
    ).toBeNull();
  });

  it("expands a sub-daily interval as one occurrence per day", () => {
    const out = expandRecurrenceInRange(
      { rule: "interval", intervalMinutes: 360, strategy: "fluid" },
      new Date(2026, 4, 15, 0),
      new Date(2026, 4, 17, 23),
    );
    // 6h cadence collapses to the first on-grid occurrence per day.
    expect(out.map(localDateTime)).toEqual([
      "2026-05-15-00-00",
      "2026-05-16-00-00",
      "2026-05-17-00-00",
    ]);
  });

  it("keeps day-or-longer intervals stepping by the interval", () => {
    const out = expandRecurrenceInRange(
      { rule: "interval", intervalMinutes: 2880, strategy: "fluid" },
      new Date("2026-05-15T08:00:00Z"),
      new Date("2026-05-20T00:00:00Z"),
    );
    expect(out.map((d) => d.toISOString())).toEqual([
      "2026-05-15T08:00:00.000Z",
      "2026-05-17T08:00:00.000Z",
      "2026-05-19T08:00:00.000Z",
    ]);
  });

  it("keeps a sub-daily grid phase when it does not align to midnight", () => {
    const out = expandRecurrenceInRange(
      { rule: "interval", intervalMinutes: 420, strategy: "fluid" },
      new Date(2026, 4, 15, 5),
      new Date(2026, 4, 16, 23, 59),
    );
    // 7h grid anchored at 05:00: next-day first occurrence is 02:00
    // (05:00 + 3×7h), not a re-anchored midnight.
    expect(out.map(localDateTime)).toEqual([
      "2026-05-15-05-00",
      "2026-05-16-02-00",
    ]);
  });
});
