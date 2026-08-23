import { describe, expect, it } from "vitest";

import {
  SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS,
  USER_ACTIVITY_PREFERENCE_KEY,
  isUserActivityRecent,
  touchUserUpdatedAt,
} from "../src/lib/user-activity";

type D1Call = { sql: string; params: unknown[] };

function d1Result(changes: number): D1Result {
  return {
    success: true,
    results: [],
    meta: {
      duration: 0,
      size_after: 0,
      rows_read: 0,
      rows_written: changes,
      last_row_id: 0,
      changed_db: changes > 0,
      changes,
    },
  };
}

function fakeD1(calls: D1Call[], changes = 1): D1Database {
  return {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async run() {
              calls.push({ sql, params });
              return d1Result(changes);
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

describe("touchUserUpdatedAt", () => {
  it("updates the control user updated timestamp", async () => {
    const calls: D1Call[] = [];
    const now = new Date("2026-06-26T12:34:56.789Z");

    const updated = await touchUserUpdatedAt(fakeD1(calls), "user-1", now);

    expect(updated).toBe(true);
    expect(calls).toEqual([
      {
        sql: 'update "user" set "updated_at" = ? where "id" = ?',
        params: [now.getTime(), "user-1"],
      },
    ]);
  });

  it("returns false when no user row is touched", async () => {
    const calls: D1Call[] = [];

    const updated = await touchUserUpdatedAt(
      fakeD1(calls, 0),
      "missing-user",
      new Date("2026-06-26T12:34:56.789Z"),
    );

    expect(updated).toBe(false);
    expect(calls).toHaveLength(1);
  });
});

describe("isUserActivityRecent", () => {
  const now = new Date("2026-08-23T12:00:00.000Z");

  it("uses the user-db preference and a 72-hour active window", () => {
    expect(USER_ACTIVITY_PREFERENCE_KEY).toBe("system:last-active-at");
    expect(SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS).toBe(72 * 60 * 60 * 1000);
  });

  const isoAgo = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("returns true for recent activity", () => {
    const active = isUserActivityRecent(isoAgo(60 * 60 * 1000), now);

    expect(active).toBe(true);
  });

  it("includes activity exactly 72 hours old", () => {
    const active = isUserActivityRecent(
      isoAgo(SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS),
      now,
    );

    expect(active).toBe(true);
  });

  it("returns false once activity is older than 72 hours", () => {
    const active = isUserActivityRecent(
      isoAgo(SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS + 1),
      now,
    );

    expect(active).toBe(false);
  });

  it.each([
    { name: "the preference is missing", updatedAt: undefined },
    { name: "the timestamp is invalid", updatedAt: "not-a-date" },
    // touchUserActivity only ever writes ISO strings; anything else is
    // corrupt data and reads as inactive, even when numerically recent.
    { name: "the value is a raw number", updatedAt: now.getTime() - 1000 },
  ])("returns false when $name", ({ updatedAt }) => {
    const active = isUserActivityRecent(updatedAt, now);

    expect(active).toBe(false);
  });
});
