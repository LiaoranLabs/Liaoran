import { log } from "./log";

export type SqlTraceDatabase = {
  db: string;
  binding?: string;
  databaseName?: string;
  databaseId?: string;
  source?: string;
};

type SqlTraceEvent = SqlTraceDatabase & {
  sql: string;
  method: string;
  paramCount?: number;
  durationMs: number;
  rowCount?: number;
  ok: boolean;
  error?: string;
};

type NormalizedSqlTraceEvent = SqlTraceEvent & {
  sqlHash: string;
};

type SqlSummaryEntry = SqlTraceDatabase & {
  sql: string;
  sqlHash: string;
  count: number;
  totalMs: number;
  maxMs: number;
  rowCount: number;
  errors: number;
  methods: Set<string>;
  paramCounts: Set<number>;
};

type SqlSummaryJsonEntry = Omit<
  SqlSummaryEntry,
  "methods" | "paramCounts"
> & {
  methods: string[];
  paramCounts: number[];
};

type SqlTraceRequestInfo = {
  method: string;
  path: string;
  requestId?: string;
};

type D1StatementMeta = {
  statement: D1PreparedStatement;
  sql: string;
  paramCount?: number;
};

type D1TraceEnv = {
  liaoran_control?: D1Database;
};

const sqlTraceCollectors = new WeakMap<object, SqlTraceCollector>();
const statementMeta = new WeakMap<object, D1StatementMeta>();

export function isSqlLogEnabled(env: unknown): boolean {
  const value = readEnvString(env, "SQL_LOG") ?? readEnvString(env, "SQL_TRACE");
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return ["1", "true", "on", "yes", "summary", "debug"].includes(normalized);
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
  let hash = 0x811c9dc5;
  for (let i = 0; i < sql.length; i += 1) {
    hash ^= sql.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export class SqlTraceCollector {
  private entries = new Map<string, SqlSummaryEntry>();
  private totalQueries = 0;
  private flushed = false;
  readonly sqlTextMax: number;
  private readonly summaryLimit: number;

  constructor(
    env: unknown,
    private readonly request?: SqlTraceRequestInfo,
  ) {
    this.sqlTextMax = readPositiveIntEnv(env, "SQL_LOG_SQL_MAX", 2000);
    this.summaryLimit = readPositiveIntEnv(env, "SQL_LOG_LIMIT", 50);
  }

  record(event: SqlTraceEvent): void {
    const normalized = normalizeSqlEvent(event, this.sqlTextMax);
    const key = [
      normalized.db,
      normalized.binding ?? "",
      normalized.databaseName ?? "",
      normalized.databaseId ?? "",
      normalized.sqlHash,
    ].join("\0");
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        db: normalized.db,
        binding: normalized.binding,
        databaseName: normalized.databaseName,
        databaseId: normalized.databaseId,
        source: normalized.source,
        sql: normalized.sql,
        sqlHash: normalized.sqlHash,
        count: 0,
        totalMs: 0,
        maxMs: 0,
        rowCount: 0,
        errors: 0,
        methods: new Set<string>(),
        paramCounts: new Set<number>(),
      };
      this.entries.set(key, entry);
    }

    entry.count += 1;
    entry.totalMs += normalized.durationMs;
    entry.maxMs = Math.max(entry.maxMs, normalized.durationMs);
    entry.rowCount += normalized.rowCount ?? 0;
    if (!normalized.ok) entry.errors += 1;
    entry.methods.add(normalized.method);
    if (typeof normalized.paramCount === "number") {
      entry.paramCounts.add(normalized.paramCount);
    }
    this.totalQueries += 1;
  }

  flush(extra?: Record<string, unknown>): void {
    if (this.flushed) return;
    this.flushed = true;
    if (this.totalQueries === 0) return;

    const entries = [...this.entries.values()].sort(
      (a, b) => b.count - a.count || b.totalMs - a.totalMs,
    );
    const shown = entries.slice(0, this.summaryLimit).map(serializeSummaryEntry);
    log.info("sql", "summary", {
      ...this.request,
      ...extra,
      totalQueries: this.totalQueries,
      uniqueQueries: this.entries.size,
      shownQueries: shown.length,
      truncatedQueries: Math.max(0, entries.length - shown.length),
      queries: shown,
    });
  }
}

export function attachSqlTraceCollector(
  env: unknown,
  collector: SqlTraceCollector,
): void {
  if (isObject(env)) sqlTraceCollectors.set(env, collector);
}

export function detachSqlTraceCollector(env: unknown): void {
  if (isObject(env)) sqlTraceCollectors.delete(env);
}

export function getSqlTraceCollector(env: unknown): SqlTraceCollector | undefined {
  return isObject(env) ? sqlTraceCollectors.get(env) : undefined;
}

export function startSqlTraceRequest(
  env: D1TraceEnv,
  request: Request,
): { finish(status?: number): void; collector: SqlTraceCollector } | undefined {
  if (!isSqlLogEnabled(env)) return undefined;

  const collector = new SqlTraceCollector(env, requestInfo(request));
  attachSqlTraceCollector(env, collector);

  const originalControlDb = env.liaoran_control;
  let restoreControlDb: (() => void) | undefined;
  if (originalControlDb) {
    try {
      env.liaoran_control = instrumentD1Database(
        originalControlDb,
        {
          db: "console-db",
          binding: "liaoran_control",
          databaseName: "liaoran-control",
        },
        collector,
      );
      restoreControlDb = () => {
        env.liaoran_control = originalControlDb;
      };
    } catch (error) {
      log.warn("sql", "control-db instrumentation failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    collector,
    finish(status?: number) {
      try {
        collector.flush(typeof status === "number" ? { status } : undefined);
      } finally {
        restoreControlDb?.();
        detachSqlTraceCollector(env);
      }
    },
  };
}

export function instrumentD1Database(
  database: D1Database,
  databaseInfo: SqlTraceDatabase,
  sink: SqlTraceCollector | unknown,
): D1Database {
  return new Proxy(database, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) =>
          instrumentStatement(target.prepare(sql), databaseInfo, sql, sink);
      }
      if (prop === "batch") {
        return (statements: D1PreparedStatement[]) =>
          tracedBatch(target, databaseInfo, statements, sink);
      }
      if (prop === "exec") {
        return (sql: string) =>
          recordSqlExecution(sink, databaseInfo, sql, "exec", undefined, () =>
            target.exec(sql),
          );
      }
      if (prop === "withSession") {
        return (constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint) =>
          instrumentD1Session(
            target.withSession(constraintOrBookmark),
            databaseInfo,
            sink,
          );
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1Database;
}

export function instrumentD1Manager<
  T extends {
    query: (
      databaseId: string,
      sql: string,
      params?: unknown[],
    ) => Promise<{ rows: unknown[][] }>;
  },
>(manager: T, env: unknown): T {
  if (!isSqlLogEnabled(env) && !getSqlTraceCollector(env)) return manager;
  return new Proxy(manager, {
    get(target, prop, receiver) {
      if (prop === "query") {
        return async (databaseId: string, sql: string, params: unknown[] = []) =>
          recordSqlExecution(
            env,
            { db: "user-db", databaseId, source: "d1-manager" },
            sql,
            "query",
            params.length,
            () => target.query(databaseId, sql, params),
          );
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as T;
}

function instrumentD1Session(
  session: D1DatabaseSession,
  databaseInfo: SqlTraceDatabase,
  sink: SqlTraceCollector | unknown,
): D1DatabaseSession {
  return new Proxy(session, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) =>
          instrumentStatement(target.prepare(sql), databaseInfo, sql, sink);
      }
      if (prop === "batch") {
        return (statements: D1PreparedStatement[]) =>
          tracedBatch(target, databaseInfo, statements, sink);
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
  sink: SqlTraceCollector | unknown,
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
            sink,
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
          recordSqlExecution(
            sink,
            databaseInfo,
            sql,
            String(prop),
            paramCount,
            () =>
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
  sink: SqlTraceCollector | unknown,
): Promise<D1Result[]> {
  const metas = statements.map((statement) => unwrapStatement(statement));
  const rawStatements = metas.map((meta) => meta.statement);
  const startedAt = Date.now();
  try {
    const result = await target.batch(rawStatements);
    const durationMs = elapsedMs(startedAt);
    metas.forEach((meta, index) => {
      recordSqlTrace(sink, {
        ...databaseInfo,
        sql: meta.sql,
        method: "batch",
        paramCount: meta.paramCount,
        durationMs,
        rowCount: rowCountFromResult(result[index]),
        ok: true,
      });
    });
    return result;
  } catch (error) {
    const durationMs = elapsedMs(startedAt);
    metas.forEach((meta) => {
      recordSqlTrace(sink, {
        ...databaseInfo,
        sql: meta.sql,
        method: "batch",
        paramCount: meta.paramCount,
        durationMs,
        ok: false,
        error: errorMessage(error),
      });
    });
    throw error;
  }
}

async function recordSqlExecution<T>(
  sink: SqlTraceCollector | unknown,
  databaseInfo: SqlTraceDatabase,
  sql: string,
  method: string,
  paramCount: number | undefined,
  execute: () => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await execute();
    recordSqlTrace(sink, {
      ...databaseInfo,
      sql,
      method,
      paramCount,
      durationMs: elapsedMs(startedAt),
      rowCount: rowCountFromResult(result),
      ok: true,
    });
    return result;
  } catch (error) {
    recordSqlTrace(sink, {
      ...databaseInfo,
      sql,
      method,
      paramCount,
      durationMs: elapsedMs(startedAt),
      ok: false,
      error: errorMessage(error),
    });
    throw error;
  }
}

function recordSqlTrace(
  sink: SqlTraceCollector | unknown,
  event: SqlTraceEvent,
): void {
  const collector =
    sink instanceof SqlTraceCollector ? sink : getSqlTraceCollector(sink);
  if (collector) {
    collector.record(event);
    return;
  }
  if (!isSqlLogEnabled(sink)) return;

  const normalized = normalizeSqlEvent(
    event,
    readPositiveIntEnv(sink, "SQL_LOG_SQL_MAX", 2000),
  );
  const fields = serializeSqlEvent(normalized);
  if (event.ok) {
    log.info("sql", "query", fields);
  } else {
    log.warn("sql", "query error", fields);
  }
}

function normalizeSqlEvent(
  event: SqlTraceEvent,
  sqlTextMax: number,
): NormalizedSqlTraceEvent {
  const normalizedSql = normalizeSql(event.sql);
  return {
    ...event,
    sql: truncate(normalizedSql, sqlTextMax),
    sqlHash: hashSql(normalizedSql),
  };
}

function serializeSqlEvent(
  event: NormalizedSqlTraceEvent,
): Record<string, unknown> {
  return {
    db: event.db,
    binding: event.binding,
    databaseName: event.databaseName,
    databaseId: event.databaseId,
    source: event.source,
    method: event.method,
    sqlHash: event.sqlHash,
    sql: event.sql,
    paramCount: event.paramCount,
    durationMs: event.durationMs,
    rowCount: event.rowCount,
    ok: event.ok,
    error: event.error,
  };
}

function serializeSummaryEntry(entry: SqlSummaryEntry): SqlSummaryJsonEntry {
  return {
    db: entry.db,
    binding: entry.binding,
    databaseName: entry.databaseName,
    databaseId: entry.databaseId,
    source: entry.source,
    sql: entry.sql,
    sqlHash: entry.sqlHash,
    count: entry.count,
    totalMs: entry.totalMs,
    maxMs: entry.maxMs,
    rowCount: entry.rowCount,
    errors: entry.errors,
    methods: [...entry.methods].sort(),
    paramCounts: [...entry.paramCounts].sort((a, b) => a - b),
  };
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

function requestInfo(request: Request): SqlTraceRequestInfo {
  const url = new URL(request.url);
  const requestId =
    request.headers.get("cf-ray") ??
    request.headers.get("x-request-id") ??
    undefined;
  return {
    method: request.method,
    path: url.pathname,
    requestId,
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

function readPositiveIntEnv(
  env: unknown,
  key: string,
  fallback: number,
): number {
  const value = readEnvString(env, key);
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 3))}...`;
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, Date.now() - startedAt);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null
  );
}
