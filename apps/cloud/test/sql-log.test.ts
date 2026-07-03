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

  it("logs console-db queries per line without bind values", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = {
      SQL_LOG: "1",
      liaoran_control: fakeD1(),
    };

    instrumentControlDbForSqlLog(env);

    await env.liaoran_control
      .prepare("select * from user where email = ?")
      .bind("secret@example.com")
      .all();
    await env.liaoran_control
      .prepare("select * from user where email = ?")
      .bind("another@example.com")
      .all();

    expect(logSpy).toHaveBeenCalledTimes(2);
    const line = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(line).toMatchObject({
      level: "info",
      tag: "sql",
      msg: "query",
      db: "console-db",
      binding: "liaoran_control",
      databaseName: "liaoran-control",
      method: "all",
      // Control-db params carry credentials, so the SQL stays a template.
      sql: "select * from user where email = ?",
      paramCount: 1,
      ok: true,
    });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain(
      "secret@example.com",
    );
  });

  it("wraps the real console-db D1 binding", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = {
      SQL_LOG: "1",
      liaoran_control: testEnv.liaoran_control,
    };

    instrumentControlDbForSqlLog(env);
    const row = await env.liaoran_control
      .prepare("select ? as value")
      .bind("hidden-value")
      .first<{ value: string }>();

    expect(row?.value).toBe("hidden-value");
    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(line).toMatchObject({
      level: "info",
      tag: "sql",
      msg: "query",
      db: "console-db",
      sql: "select ? as value",
      paramCount: 1,
      ok: true,
    });
    expect(JSON.stringify(line)).not.toContain("hidden-value");
  });

  it("instruments each env at most once", () => {
    const env = {
      SQL_LOG: "1",
      liaoran_control: fakeD1(),
    };

    instrumentControlDbForSqlLog(env);
    const instrumented = env.liaoran_control;
    instrumentControlDbForSqlLog(env);

    expect(env.liaoran_control).toBe(instrumented);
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

  it("logs user-db manager queries with interpolated params when no request collector exists", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const manager: UserDataManager = {
      async query() {
        return { rows: [["row-1"]] };
      },
      async exportSqlDump() {
        return { status: "complete" as const };
      },
      doIdFor: (userId) => `do-${userId}`,
    };

    const wrapped = instrumentUserDataManager(manager, { SQL_LOG: "1" });
    await wrapped.query("user-db-1", "select * from task where id = ?", [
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
      sql: "select * from task where id = 'task-id-1'",
      paramCount: 1,
      rowCount: 1,
      ok: true,
    });
  });
});

function fakeD1(): D1Database {
  return {
    prepare(query: string) {
      return fakeStatement(query);
    },
    async batch(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((statement) => statement.run()));
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
    withSession() {
      return {
        prepare(query: string) {
          return fakeStatement(query);
        },
        async batch(statements: D1PreparedStatement[]) {
          return Promise.all(statements.map((statement) => statement.run()));
        },
        getBookmark() {
          return null;
        },
      } as D1DatabaseSession;
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as D1Database;
}

function fakeStatement(query: string, values: unknown[] = []): D1PreparedStatement {
  return {
    bind(...nextValues: unknown[]) {
      return fakeStatement(query, nextValues);
    },
    async first() {
      return { query, values };
    },
    async run() {
      return d1Result([{ query, values }]);
    },
    async all() {
      return d1Result([{ query, values }]);
    },
    async raw() {
      return [[query, values.length]];
    },
  } as D1PreparedStatement;
}

function d1Result(results: Record<string, unknown>[]): D1Result {
  return {
    success: true,
    meta: {},
    results,
  } as D1Result;
}
