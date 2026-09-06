import { errorMessage, log } from "./log";
import { fnv1a32 } from "./hash";

export type SqlTraceDatabase = {
  db: string;
  binding?: string;
  databaseName?: string;
  userId?: string;
  source?: string;

  redactParams?: boolean;
};

type SqlTraceBase = SqlTraceDatabase & {
  sql: string;
  method: string;
  paramCount?: number;
  params?: readonly unknown[];
};

const SQL_LOG_FLAG_VALUES = new Set(["1", "true", "on", "yes"]);
const tracedBindings = new WeakSet<object>();

export function instrumentControlDbForSqlLog(env: {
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
      db: tenantKey ? "user-db" : "control-db",
      binding: "HYPERDRIVE",
      userId: tenantKey,
      redactParams: true,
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

export function interpolateSqlForLog(
  sql: string,
  params: readonly unknown[],
): string {
  if (params.length === 0) return sql;
  let out = "";
  let paramIndex = 0;
  let quote: "'" | '"' | "`" | null = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]!;
    const next = sql[index + 1];
    if (lineComment) {
      out += char;
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      out += char;
      if (char === "*" && next === "/") {
        out += next;
        index += 1;
        blockComment = false;
      }
      continue;
    }
    if (quote) {
      out += char;
      if (char === quote) {
        if (next === quote) {
          out += quote;
          index += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "-" && next === "-") {
      lineComment = true;
      out += char;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      out += char;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      out += char;
      continue;
    }
    if (char === "?" && paramIndex < params.length) {
      out += sqlLiteral(params[paramIndex]);
      paramIndex += 1;
      continue;
    }
    out += char;
  }
  return out;
}

export function sqlLiteral(value: unknown): string {
  if (value == null) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "NULL";
    return String(value);
  }
  if (typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (value instanceof ArrayBuffer) return blobLiteral(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) {
    return blobLiteral(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
    );
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function blobLiteral(bytes: Uint8Array): string {
  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `X'${hex}'`;
}

export function hashSql(sql: string): string {
  return fnv1a32(sql).toString(16).padStart(8, "0");
}

export function instrumentUserDataManager<
  T extends {
    query: (
      userId: string,
      sql: string,
      params?: unknown[],
    ) => Promise<{ rows: unknown[][] }>;
  },
>(manager: T, env: unknown): T {
  if (!isSqlLogEnabled(env)) return manager;
  return new Proxy(manager, {
    get(target, prop, receiver) {
      if (prop === "query") {
        return async (userId: string, sql: string, params: unknown[] = []) =>
          recordSqlExecution(
            {
              db: "user-db",
              userId,
              source: "user-data-manager",
              redactParams: true,
            },
            sql,
            "query",
            params,
            () => target.query(userId, sql, params),
          );
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as T;
}

export function traceSqlStorageExecution<T>(
  env: unknown,
  databaseInfo: SqlTraceDatabase,
  sql: string,
  params: readonly unknown[],
  execute: () => T,
): T {
  if (!isSqlLogEnabled(env)) return execute();
  const base: SqlTraceBase = { ...databaseInfo, sql, method: "exec", params };
  const startedAt = Date.now();
  try {
    const result = execute();
    emitSqlTrace(base, startedAt, { ok: true, result });
    return result;
  } catch (error) {
    emitSqlTrace(base, startedAt, { ok: false, error });
    throw error;
  }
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
  const params = base.redactParams ? undefined : base.params;
  const fields = {
    db: base.db,
    binding: base.binding,
    databaseName: base.databaseName,
    userId: base.userId,
    source: base.source,
    method: base.method,
    sqlHash: hashSql(normalizeSql(base.sql)),
    sql: interpolateSqlForLog(base.sql, params ?? []),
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
