import { errorMessage, log } from "./log";

export type SqlTraceDatabase = {
  db: string;
  binding?: string;
  databaseName?: string;
  userId?: string;
  source?: string;
  // Enforced at the sink: bound values are dropped before logging. Set for
  // the control DB, whose params carry credentials (session tokens, OAuth
  // secrets) rather than user task data.
  redactParams?: boolean;
};

type SqlTraceBase = SqlTraceDatabase & {
  sql: string;
  method: string;
  paramCount?: number;
  params?: readonly unknown[];
};

type D1StatementMeta = {
  statement: D1PreparedStatement;
  sql: string;
  paramCount?: number;
};

type D1TraceEnv = {
  liaoran_control?: D1Database;
};

const SQL_LOG_FLAG_VALUES = new Set(["1", "true", "on", "yes"]);
const statementMeta = new WeakMap<object, D1StatementMeta>();
const instrumentedEnvs = new WeakSet<object>();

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

// Substitute bound values into `?` placeholders (SQLite literal quoting;
// quote- and comment-aware so `?` inside string literals or comments is
// left alone) — log lines carry one runnable statement instead of
// template + params.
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

// Render one value as a SQLite literal. Shared with the bootstrap dump
// builder in user-data.ts, so interpolated log SQL and dump SQL agree.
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

/** 32-bit FNV-1a over a string. Shared by SQL fingerprints here and the
 * workspace skills catalog fingerprint. */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function hashSql(sql: string): string {
  return fnv1a32(sql).toString(16).padStart(8, "0");
}

// Swap the control D1 binding for a logging proxy, once per env. Every
// query logs one "sql"/"query" line — there is no aggregation mode. The
// swap is isolate-permanent, not request-scoped; the middleware call in
// worker.ts is just the first convenient entry point.
export function instrumentControlDbForSqlLog(env: D1TraceEnv): void {
  if (!isSqlLogEnabled(env)) return;
  if (!isObject(env) || instrumentedEnvs.has(env)) return;
  instrumentedEnvs.add(env);
  const control = env.liaoran_control;
  if (!control) return;
  try {
    env.liaoran_control = instrumentD1Database(control, {
      db: "console-db",
      binding: "liaoran_control",
      databaseName: "liaoran-control",
      redactParams: true,
    });
  } catch (error) {
    log.warn("sql", "control-db instrumentation failed", {
      error: errorMessage(error),
    });
  }
}

function instrumentD1Database(
  database: D1Database,
  databaseInfo: SqlTraceDatabase,
): D1Database {
  return new Proxy(database, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) =>
          instrumentStatement(target.prepare(sql), databaseInfo, sql);
      }
      if (prop === "batch") {
        return (statements: D1PreparedStatement[]) =>
          tracedBatch(target, databaseInfo, statements);
      }
      if (prop === "exec") {
        return (sql: string) =>
          recordSqlExecution(databaseInfo, sql, "exec", undefined, () =>
            target.exec(sql),
          );
      }
      if (prop === "withSession") {
        return (constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint) =>
          instrumentD1Session(
            target.withSession(constraintOrBookmark),
            databaseInfo,
          );
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1Database;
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
            { db: "user-db", userId, source: "user-data-manager" },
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

// Trace a synchronous DO SqlStorage execution (the sync engine runs SQL
// inside the Durable Object, which neither the D1 nor the UserDataManager
// instrumentation can see).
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

function instrumentD1Session(
  session: D1DatabaseSession,
  databaseInfo: SqlTraceDatabase,
): D1DatabaseSession {
  return new Proxy(session, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) =>
          instrumentStatement(target.prepare(sql), databaseInfo, sql);
      }
      if (prop === "batch") {
        return (statements: D1PreparedStatement[]) =>
          tracedBatch(target, databaseInfo, statements);
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1DatabaseSession;
}

function instrumentStatement(
  statement: D1PreparedStatement,
  databaseInfo: SqlTraceDatabase,
  sql: string,
  paramCount?: number,
): D1PreparedStatement {
  const proxy = new Proxy(statement, {
    get(target, prop, receiver) {
      if (prop === "bind") {
        return (...values: unknown[]) =>
          instrumentStatement(
            target.bind(...values),
            databaseInfo,
            sql,
            values.length,
          );
      }
      if (
        prop === "run" ||
        prop === "all" ||
        prop === "raw" ||
        prop === "first"
      ) {
        return (...args: unknown[]) =>
          recordSqlExecution(databaseInfo, sql, String(prop), paramCount, () =>
            (
              target[prop as keyof Pick<
                D1PreparedStatement,
                "run" | "all" | "raw" | "first"
              >] as (...methodArgs: unknown[]) => Promise<unknown>
            ).apply(target, args),
          );
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1PreparedStatement;
  const meta = { statement, sql, paramCount };
  statementMeta.set(statement, meta);
  statementMeta.set(proxy, meta);
  return proxy;
}

async function tracedBatch(
  target: Pick<D1Database, "batch"> | Pick<D1DatabaseSession, "batch">,
  databaseInfo: SqlTraceDatabase,
  statements: D1PreparedStatement[],
): Promise<D1Result[]> {
  const metas = statements.map((statement) => unwrapStatement(statement));
  const rawStatements = metas.map((meta) => meta.statement);
  const startedAt = Date.now();
  const baseFor = (meta: D1StatementMeta): SqlTraceBase => ({
    ...databaseInfo,
    sql: meta.sql,
    method: "batch",
    paramCount: meta.paramCount,
  });
  try {
    const result = await target.batch(rawStatements);
    metas.forEach((meta, index) => {
      emitSqlTrace(baseFor(meta), startedAt, {
        ok: true,
        result: result[index],
      });
    });
    return result;
  } catch (error) {
    for (const meta of metas) {
      emitSqlTrace(baseFor(meta), startedAt, { ok: false, error });
    }
    throw error;
  }
}

// Async twin of traceSqlStorageExecution for the D1/UserDataManager paths.
// `paramCountOrParams`: D1 statements only know their bind count; user-db
// callers pass the values themselves for interpolation.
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

// Single sink for every trace line. Callers only exist when SQL_LOG is
// enabled (installers and traceSqlStorageExecution gate), so no re-check
// here. One runnable statement per line: raw SQL with bound values joined
// in, unless the database is marked redactParams. The normalized shape
// drives sqlHash so identical queries group in the dashboard.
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

function unwrapStatement(statement: D1PreparedStatement): D1StatementMeta {
  if (isObject(statement)) {
    const meta = statementMeta.get(statement);
    if (meta) return meta;
  }
  return {
    statement,
    sql: "<unknown prepared statement>",
  };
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
    (typeof value === "object" || typeof value === "function") &&
    value !== null
  );
}
