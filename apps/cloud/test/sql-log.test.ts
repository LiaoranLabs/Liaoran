import { env as testEnv } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserDataManager } from "../src/lib/user-data-manager";
import {
  hashSql,
  instrumentUserDataManager,
  isSqlLogEnabled,
  normalizeSql,
  startSqlTraceRequest,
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
  });

  it("summarizes console-db frequency without logging params", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = {
      SQL_LOG: "1",
      liaoran_control: fakeD1(),
    };

    const trace = startSqlTraceRequest(
      env,
      new Request("https://liaoran.com/api/backoffice/users", {
        headers: { "cf-ray": "ray-1" },
      }),
    );

    await env.liaoran_control
      .prepare("select * from user where email = ?")
      .bind("secret@example.com")
      .all();
    await env.liaoran_control
      .prepare("select * from user where email = ?")
      .bind("another@example.com")
      .all();

    trace?.finish(200);

    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(line).toMatchObject({
      level: "info",
      tag: "sql",
      msg: "summary",
      method: "GET",
      path: "/api/backoffice/users",
      requestId: "ray-1",
      status: 200,
      totalQueries: 2,
      uniqueQueries: 1,
    });
    expect(line.queries[0]).toMatchObject({
      db: "console-db",
      binding: "liaoran_control",
      databaseName: "liaoran-control",
      sql: "select * from user where email = ?",
      count: 2,
      paramCounts: [1],
    });
    expect(JSON.stringify(line)).not.toContain("secret@example.com");
  });

  it("wraps the real console-db D1 binding", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = {
      SQL_LOG: "1",
      liaoran_control: testEnv.liaoran_control,
    };

    const trace = startSqlTraceRequest(
      env,
      new Request("https://liaoran.com/api/health"),
    );
    const row = await env.liaoran_control
      .prepare("select ? as value")
      .bind("hidden-value")
      .first<{ value: string }>();
    trace?.finish(204);

    expect(row?.value).toBe("hidden-value");
    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(line).toMatchObject({
      level: "info",
      tag: "sql",
      msg: "summary",
      path: "/api/health",
      status: 204,
      totalQueries: 1,
    });
    expect(line.queries[0]).toMatchObject({
      db: "console-db",
      sql: "select ? as value",
      count: 1,
    });
    expect(JSON.stringify(line)).not.toContain("hidden-value");
  });

  it("logs user-db manager queries when no request collector exists", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const manager: UserDataManager = {
      async query() {
        return { rows: [["row-1"]] };
      },
    };

    const wrapped = instrumentUserDataManager(manager, { SQL_LOG: "1" });
    await wrapped.query("user-db-1", "select * from task where id = ?", [
      "secret-task-id",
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
      sql: "select * from task where id = ?",
      paramCount: 1,
      rowCount: 1,
      ok: true,
    });
    expect(JSON.stringify(line)).not.toContain("secret-task-id");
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
