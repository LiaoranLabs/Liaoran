import { PostgresStore } from "../src/lib/postgres";
import { env as testEnv } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hashSql,
  instrumentPostgresForSqlLog,
  isSqlLogEnabled,
  normalizeSql,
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
    instrumentPostgresForSqlLog(env);
    instrumentPostgresForSqlLog(env);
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
      db: "postgres",
      scope: "global",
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
    instrumentPostgresForSqlLog(env);
    await tracePostgresQuery(
      binding,
      "tenant",
      "SELECT $1::text",
      ["secret"],
      async () => [],
    );
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({
      db: "postgres",
      scope: "tenant",
      binding: "HYPERDRIVE",
      tenantKey: "tenant",
      sql: "SELECT $1::text",
      paramCount: 1,
      ok: true,
    });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain("secret");
  });

});
