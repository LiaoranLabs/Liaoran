import { errorMessage, log } from "./log";
import { fnv1a32 } from "./hash";

export type SqlTraceDatabase = {
  db: string;
  binding?: string;
  tenantKey?: string;
  scope?: "global" | "tenant";
};

type SqlTraceBase = SqlTraceDatabase & {
  sql: string;
  method: string;
  paramCount?: number;
  params?: readonly unknown[];
};

const SQL_LOG_FLAG_VALUES = new Set(["1", "true", "on", "yes"]);
const tracedBindings = new WeakSet<object>();

export function instrumentPostgresForSqlLog(env: {
  HYPERDRIVE?: object;
}): void {
  if (env.HYPERDRIVE && isSqlLogEnabled(env))
    tracedBindings.add(env.HYPERDRIVE);
}

export function tracePostgresQuery<T>(
  binding: object,
  tenantKey: string | undefined,
  sql: string,
  params: readonly unknown[],
  execute: () => Promise<T>,
): Promise<T> {
  if (!tracedBindings.has(binding)) return execute();
  return recordSqlExecution(
    {
      db: "postgres",
      scope: tenantKey ? "tenant" : "global",
      binding: "HYPERDRIVE",
      tenantKey,
    },
    sql,
    "query",
    params,
    execute,
  );
}

export function isSqlLogEnabled(env: unknown): boolean {
  const value = readEnvString(env, "SQL_LOG");
  return SQL_LOG_FLAG_VALUES.has(value?.trim().toLowerCase() ?? "");
}

export function normalizeSql(sql: string): string {
  return sql
    .replace(/x'[^']*'/gi, "?")
    .replace(/'([^']|'')*'/g, "?")
    .replace(/\b\d+(?:\.\d+)?\b/g, "?")
    .replace(/\(\s*\?(?:\s*,\s*\?){2,}\s*\)/g, "(?)")
    .replace(/\s+/g, " ")
    .trim();
}

export function hashSql(sql: string): string {
  return fnv1a32(sql).toString(16).padStart(8, "0");
}

async function recordSqlExecution<T>(
  databaseInfo: SqlTraceDatabase,
  sql: string,
  method: string,
  paramCountOrParams: number | readonly unknown[] | undefined,
  execute: () => Promise<T>,
): Promise<T> {
  const base: SqlTraceBase =
    typeof paramCountOrParams === "number" || paramCountOrParams === undefined
      ? { ...databaseInfo, sql, method, paramCount: paramCountOrParams }
      : { ...databaseInfo, sql, method, params: paramCountOrParams };
  const startedAt = Date.now();
  try {
    const result = await execute();
    emitSqlTrace(base, startedAt, { ok: true, result });
    return result;
  } catch (error) {
    emitSqlTrace(base, startedAt, { ok: false, error });
    throw error;
  }
}

function emitSqlTrace(
  base: SqlTraceBase,
  startedAt: number,
  outcome: { ok: true; result: unknown } | { ok: false; error: unknown },
): void {
  const fields = {
    db: base.db,
    binding: base.binding,
    tenantKey: base.tenantKey,
    scope: base.scope,
    method: base.method,
    sqlHash: hashSql(normalizeSql(base.sql)),
    sql: base.sql,
    paramCount: base.paramCount ?? base.params?.length,
    durationMs: elapsedMs(startedAt),
    rowCount: outcome.ok ? rowCountFromResult(outcome.result) : undefined,
    ok: outcome.ok,
    error: outcome.ok ? undefined : errorMessage(outcome.error),
  };
  if (outcome.ok) {
    log.info("sql", "query", fields);
  } else {
    log.warn("sql", "query error", fields);
  }
}

function rowCountFromResult(result: unknown): number | undefined {
  if (Array.isArray(result)) return result.length;
  if (!isObject(result)) return undefined;
  const rows = (result as { rows?: unknown }).rows;
  if (Array.isArray(rows)) return rows.length;
  const results = (result as { results?: unknown }).results;
  return Array.isArray(results) ? results.length : undefined;
}

function readEnvString(env: unknown, key: string): string | undefined {
  if (!isObject(env)) return undefined;
  const value = (env as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, Date.now() - startedAt);
}

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" || typeof value === "function") && value !== null
  );
}
