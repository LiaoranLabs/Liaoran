import { PostgresStore } from "../src/lib/postgres";
import { env as testEnv } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserDataManager } from "../src/lib/user-data-manager";
import {
  hashSql,
  instrumentControlDbForSqlLog,
  instrumentUserDataManager,
  isSqlLogEnabled,
  normalizeSql,
  traceSqlStorageExecution,
  tracePostgresQuery,
} from "../src/lib/sql-log";

describe("sql log", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes SQL shapes without retaining literal values", () => {
    const sql = normalizeSql(
      "select * from user where email = 'secret@example.com' and id in (?, ?, ?) and n = 42",
    );

    expect(sql).toBe(
      "select * from user where email = ? and id in (?) and n = ?",
    );
    expect(hashSql(sql)).toMatch(/^[0-9a-f]{8}$/);
  });

  it("enables SQL logging only from SQL_LOG", () => {
    expect(isSqlLogEnabled({ SQL_TRACE: "1" })).toBe(false);
    expect(isSqlLogEnabled({ IS_DEV: "1" })).toBe(false);
    expect(isSqlLogEnabled({ SQL_LOG: "1" })).toBe(true);
    expect(isSqlLogEnabled({ IS_DEV: "0", SQL_LOG: "1" })).toBe(true);
    // "summary" died with the aggregation mode; unknown values disable.
    expect(isSqlLogEnabled({ SQL_LOG: "summary" })).toBe(false);
  });

  it("logs PostgreSQL control queries without bind values", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const binding = { connectionString: testEnv.HYPERDRIVE.connectionString };
    const env = { SQL_LOG: "1", HYPERDRIVE: binding };
    instrumentControlDbForSqlLog(env);
    instrumentControlDbForSqlLog(env);
    const store = new PostgresStore(binding);
    const [row] = await store.sql.exec(
      "SELECT $1::text AS value",
      "hidden-value",
    );
    expect(row?.value).toBe("hidden-value");
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({
      level: "info",
      tag: "sql",
      msg: "query",
      db: "control-db",
      binding: "HYPERDRIVE",
      method: "query",
      sql: "SELECT $1::text AS value",
      paramCount: 1,
      ok: true,
    });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain("hidden-value");
  });

  it("redacts PostgreSQL tenant query parameters as well", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const binding = {};
    const env = { HYPERDRIVE: binding, SQL_LOG: "1" };
    instrumentControlDbForSqlLog(env);
    await tracePostgresQuery(
      binding,
      "tenant",
      "SELECT $1::text",
      ["secret"],
      async () => [],
    );
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({
      db: "user-db",
      binding: "HYPERDRIVE",
      userId: "tenant",
      sql: "SELECT $1::text",
      paramCount: 1,
      ok: true,
    });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain("secret");
  });

  it("logs DO sync statement executions as one interpolated runnable SQL", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const rows = traceSqlStorageExecution(
      { SQL_LOG: "1" },
      { db: "user-db", userId: "user-db-1", source: "sync-push" },
      "INSERT INTO labels (name, kind, order_num) VALUES (?, ?, 42) ON CONFLICT(name) DO NOTHING",
      ["it's mine", "label"],
      () => [["row-value"]],
    );

    expect(rows).toEqual([["row-value"]]);
    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(line).toMatchObject({
      level: "info",
      tag: "sql",
      msg: "query",
      db: "user-db",
      userId: "user-db-1",
      source: "sync-push",
      method: "exec",
      // Params are interpolated into the placeholders (with SQLite
      // escaping) so the line carries one replayable statement.
      sql: "INSERT INTO labels (name, kind, order_num) VALUES ('it''s mine', 'label', 42) ON CONFLICT(name) DO NOTHING",
      paramCount: 2,
      rowCount: 1,
      ok: true,
    });
    expect(line.sqlHash).toMatch(/^[0-9a-f]{8}$/);
  });

  it("does not interpolate question marks inside string literals", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    traceSqlStorageExecution(
      { SQL_LOG: "1" },
      { db: "user-db", userId: "user-db-1", source: "sync-push" },
      "UPDATE tasks SET title = '?' WHERE id = ? AND note = ?",
      ["task-1", null],
      () => [],
    );

    const line = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(line.sql).toBe(
      "UPDATE tasks SET title = '?' WHERE id = 'task-1' AND note = NULL",
    );
  });

  it("skips DO sync statement tracing when SQL_LOG is off", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    traceSqlStorageExecution(
      {},
      { db: "user-db", userId: "user-db-1", source: "sync-push" },
      "SELECT 1",
      [],
      () => [],
    );

    expect(logSpy).not.toHaveBeenCalled();
  });

  it("redacts user-db manager query parameters when no request collector exists", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const manager: UserDataManager = {
      async query() {
        return { rows: [["row-1"]] };
      },
      async entityBatch() {
        return { results: [] };
      },
      doIdFor: (userId) => `do-${userId}`,
    };

    const wrapped = instrumentUserDataManager(manager, { SQL_LOG: "1" });
    await wrapped.query("user-db-1", "select * from task where id = $1", [
      "task-id-1",
    ]);

    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(line).toMatchObject({
      level: "info",
      tag: "sql",
      msg: "query",
      db: "user-db",
      userId: "user-db-1",
      source: "user-data-manager",
      method: "query",
      sql: "select * from task where id = $1",
      paramCount: 1,
      rowCount: 1,
      ok: true,
    });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain("task-id-1");
  });
});
