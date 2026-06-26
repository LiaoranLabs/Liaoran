import assert from "node:assert/strict";
import { test } from "node:test";

import { touchBetterAuthSessionUpdatedAt } from "../src/lib/auth-session-touch";

function fakeD1(calls: Array<{ sql: string; params: unknown[] }>): D1Database {
  return {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async run() {
              calls.push({ sql, params });
              return { success: true };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

test("touchBetterAuthSessionUpdatedAt updates the session row by token", async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const updated = await touchBetterAuthSessionUpdatedAt(
    fakeD1(calls),
    { session: { id: "session-row-id", token: "session-token" } },
    new Date("2026-06-26T12:34:56.789Z"),
  );

  assert.equal(updated, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /update "session"/i);
  assert.match(calls[0].sql, /where "token" = \?/i);
  assert.deepEqual(calls[0].params, [
    new Date("2026-06-26T12:34:56.789Z").getTime(),
    "session-token",
  ]);
});

test("touchBetterAuthSessionUpdatedAt falls back to the session row id", async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const updated = await touchBetterAuthSessionUpdatedAt(
    fakeD1(calls),
    { session: { id: "session-row-id" } },
    new Date("2026-06-26T12:34:56.789Z"),
  );

  assert.equal(updated, true);
  assert.match(calls[0].sql, /where "id" = \?/i);
  assert.deepEqual(calls[0].params, [
    new Date("2026-06-26T12:34:56.789Z").getTime(),
    "session-row-id",
  ]);
});

test("touchBetterAuthSessionUpdatedAt skips malformed sessions", async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const updated = await touchBetterAuthSessionUpdatedAt(
    fakeD1(calls),
    { session: {} },
    new Date("2026-06-26T12:34:56.789Z"),
  );

  assert.equal(updated, false);
  assert.deepEqual(calls, []);
});
