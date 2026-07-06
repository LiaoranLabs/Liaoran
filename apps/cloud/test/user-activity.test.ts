import { describe, expect, it } from "vitest";

import { touchUserUpdatedAt } from "../src/lib/user-activity";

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
