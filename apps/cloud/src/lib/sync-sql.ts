import {
  isSimpleInsertValuesSql,
  SYNC_BOOTSTRAP_TABLES,
  type SqlParam,
  type SqlStatementSyncPayload,
  type SyncBootstrapTable,
} from "@liaoran/shared";

// The synced tables are exactly the ones we bootstrap-dump; keep the
// list canonical in @liaoran/shared rather than re-hardcoding it here.
export const USER_SYNC_TABLES = new Set<string>(SYNC_BOOTSTRAP_TABLES);

// Coerce an arbitrary JS value into a SqlParam for a sync-op statement:
// Dates → ISO, primitives pass through, everything else → JSON.
export function toSyncParam(value: unknown): SqlParam {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return value;
  }
  return JSON.stringify(value);
}

const SIMPLE_SQL_ERROR =
  "SQL op must use only simple INSERT, UPDATE, or DELETE statements";
const SQLITE_SCHEMA_TABLE = "sqlite_schema";
const SYNC_METADATA_TABLES = new Set(["user_oplog", "sync_meta"]);

type DurableSql = Pick<SqlStorage, "exec">;

interface ExplainRow {
  [key: string]: SqlStorageValue;
  opcode: string;
  p2: number;
}

interface QueryPlanRow {
  [key: string]: SqlStorageValue;
  detail: string;
}

export interface SyncSqlAnalysis {
  writeTables: string[];
  readTables: string[];
  syncMutationTable: SyncBootstrapTable | null;
  hasSchemaWrite: boolean;
  hasNonPortablePlan: boolean;
}

export class SyncSqlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncSqlValidationError";
  }
}

export function analyzeSyncSql(
  sql: DurableSql,
  statement: SqlStatementSyncPayload,
): SyncSqlAnalysis {
  if (!statement.sql.trim()) {
    throw new SyncSqlValidationError("SQL statement is empty");
  }
  assertSingleSqlStatement(statement.sql);

  const rootPages = readRootPageMap(sql);
  const explainRows = execParserRows<ExplainRow>(
    sql,
    `EXPLAIN ${statement.sql}`,
    statement.params,
  );
  // A plain INSERT ... VALUES only "reads" for FK checks, which the plan
  // check would misflag — and since the plan feeds nothing else, skip the
  // EXPLAIN QUERY PLAN round-trip entirely for that shape.
  const simpleInsert = isSimpleInsertValuesSql(statement.sql);
  const planRows = simpleInsert
    ? []
    : execOptionalParserRows<QueryPlanRow>(
        sql,
        `EXPLAIN QUERY PLAN ${statement.sql}`,
        statement.params,
      );
  const writeTables = new Set<string>();
  const readTables = new Set<string>();

  for (const row of explainRows) {
    if (row.opcode !== "OpenWrite" && row.opcode !== "OpenRead") continue;
    const table = rootPageToTable(rootPages, row.p2);
    if (!table) continue;
    if (row.opcode === "OpenWrite") writeTables.add(table);
    if (row.opcode === "OpenRead") readTables.add(table);
  }

  const syncWriteTables = [...writeTables].filter((table) =>
    USER_SYNC_TABLES.has(table),
  ) as SyncBootstrapTable[];
  const syncMutationTable =
    syncWriteTables.length === 1 ? syncWriteTables[0]! : null;
  return {
    writeTables: [...writeTables].sort(),
    readTables: [...readTables].sort(),
    syncMutationTable,
    hasSchemaWrite: writeTables.has(SQLITE_SCHEMA_TABLE),
    hasNonPortablePlan:
      !simpleInsert && hasNonPortableQueryPlan(planRows, syncMutationTable),
  };
}

export function assertSyncSqlAllowed(
  sql: DurableSql,
  statement: SqlStatementSyncPayload,
): SyncSqlAnalysis {
  const analysis = analyzeSyncSql(sql, statement);
  return assertSyncSqlAnalysisAllowed(analysis);
}

export function assertSyncSqlAnalysisAllowed(
  analysis: SyncSqlAnalysis,
): SyncSqlAnalysis {
  if (analysis.writeTables.some((table) => SYNC_METADATA_TABLES.has(table))) {
    throw new SyncSqlValidationError("SQL op cannot write sync metadata");
  }
  if (analysis.hasSchemaWrite) {
    throw new SyncSqlValidationError("SQL op contains a forbidden statement");
  }
  const unsupportedRead = analysis.readTables.find(
    (table) =>
      table !== SQLITE_SCHEMA_TABLE &&
      table !== analysis.syncMutationTable &&
      !USER_SYNC_TABLES.has(table),
  );
  if (unsupportedRead) {
    throw new SyncSqlValidationError(
      `SQL op has unsupported table reference: ${unsupportedRead}`,
    );
  }
  if (!analysis.syncMutationTable || analysis.writeTables.length !== 1) {
    const table = analysis.writeTables.find((name) => name !== SQLITE_SCHEMA_TABLE);
    throw new SyncSqlValidationError(
      `SQL op targets an unsupported table: ${table ?? "unknown"}`,
    );
  }
  if (
    analysis.hasNonPortablePlan
  ) {
    throw new SyncSqlValidationError(SIMPLE_SQL_ERROR);
  }
  return analysis;
}

export function assertDoesNotWriteSyncMetadata(
  analysis: SyncSqlAnalysis,
): void {
  if (analysis.writeTables.some((table) => SYNC_METADATA_TABLES.has(table))) {
    throw new SyncSqlValidationError("SQL op cannot write sync metadata");
  }
}

function execParserRows<Row extends Record<string, SqlStorageValue>>(
  sql: DurableSql,
  statement: string,
  params: readonly SqlParam[],
): Row[] {
  try {
    return [...sql.exec<Row>(statement, ...params)];
  } catch (err) {
    throw new SyncSqlValidationError(
      err instanceof Error ? err.message : String(err),
    );
  }
}

function execOptionalParserRows<Row extends Record<string, SqlStorageValue>>(
  sql: DurableSql,
  statement: string,
  params: readonly SqlParam[],
): Row[] {
  try {
    return [...sql.exec<Row>(statement, ...params)];
  } catch {
    return [];
  }
}

function readRootPageMap(sql: DurableSql): Map<number, string> {
  const rows = [
    ...sql.exec<{
      rootpage: number | null;
      tbl_name: string;
      name: string;
      type: string;
    }>(
      `SELECT rootpage, tbl_name, name, type
       FROM sqlite_master
       WHERE rootpage IS NOT NULL AND rootpage > 0`,
    ),
  ];
  const rootPages = new Map<number, string>([[1, SQLITE_SCHEMA_TABLE]]);
  for (const row of rows) {
    if (!row.rootpage) continue;
    rootPages.set(
      row.rootpage,
      (row.type === "table" ? row.name : row.tbl_name).toLowerCase(),
    );
  }
  return rootPages;
}

function rootPageToTable(
  rootPages: ReadonlyMap<number, string>,
  rootPage: number,
): string | null {
  return rootPages.get(rootPage)?.toLowerCase() ?? null;
}

function hasNonPortableQueryPlan(
  rows: readonly QueryPlanRow[],
  mutationTable: string | null,
): boolean {
  for (const row of rows) {
    if (/\b(subquery|materialize|compound|co-routine)\b/i.test(row.detail)) {
      return true;
    }
    const table = queryPlanTable(row.detail);
    if (table && mutationTable && table !== mutationTable) return true;
  }
  return false;
}

function queryPlanTable(detail: string): string | null {
  const match = /^(?:scan|search)\s+(?:"([^"]+)"|`([^`]+)`|([a-zA-Z_][\w]*))/i.exec(
    detail.trim(),
  );
  const table = match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
  if (!table || table.toLowerCase() === "constant") return null;
  return table.toLowerCase();
}

function assertSingleSqlStatement(sql: string): void {
  let quote: "'" | '"' | "`" | null = null;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < sql.length; index++) {
    const char = sql[index]!;
    const next = sql[index + 1];
    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index++;
      }
      continue;
    }
    if (quote) {
      if (char === quote) {
        if (next === quote) {
          index++;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "-" && next === "-") {
      lineComment = true;
      index++;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index++;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === ";") {
      const rest = sql.slice(index + 1).trim();
      if (rest.length > 0) {
        throw new SyncSqlValidationError("SQL op must contain one statement");
      }
    }
  }
}
