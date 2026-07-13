import {
  SYNC_ENTITY_COLUMNS,
  SYNC_PRIMARY_KEYS,
  type SyncEntityName,
} from "../sync/oplog.ts";
import type { LocalSqlStatement } from "./types.ts";

// Derived from the canonical Drizzle entity registry so upsert
// canonicalization can only ever apply to synchronized tables.
export type SyncTableName = SyncEntityName;

function columnName(table: SyncTableName, key: string): string {
  const column = SYNC_ENTITY_COLUMNS[table].find(
    (candidate) => candidate.property === key || candidate.column === key,
  );
  if (!column) throw new Error(`Unknown ${table}.${key} column`);
  return column.column;
}

function sqlParam(value: unknown): string | number | boolean | null {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value) || (typeof value === "object" && value !== null)) {
    return JSON.stringify(value);
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return value;
  }
  return String(value);
}

function rowEntries(table: SyncTableName, row: Record<string, unknown>) {
  return Object.entries(row)
    .filter(([key, value]) => key !== "role" && value !== undefined)
    .map(
      ([key, value]) => [columnName(table, key), sqlParam(value)] as const,
    );
}

export function upsertClause(
  table: SyncTableName,
  columns: readonly string[],
): string {
  const primaryKeys = SYNC_PRIMARY_KEYS[table].map((key) =>
    columnName(table, key),
  );
  const updateColumns = columns.filter((column) => !primaryKeys.includes(column));
  const conflict = primaryKeys.join(", ");
  if (updateColumns.length === 0) {
    return ` ON CONFLICT(${conflict}) DO NOTHING`;
  }
  return ` ON CONFLICT(${conflict}) DO UPDATE SET ${updateColumns
    .map((column) => `${column} = excluded.${column}`)
    .join(", ")}`;
}

function insertStatement(
  table: SyncTableName,
  row: Record<string, unknown>,
  conflictClause: (columns: readonly string[]) => string,
): LocalSqlStatement {
  const entries = rowEntries(table, row);
  if (entries.length === 0) {
    throw new Error(`Cannot build empty INSERT for ${table}`);
  }
  const columns = entries.map(([column]) => column);
  return {
    sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns
      .map(() => "?")
      .join(", ")})${conflictClause(columns)}`,
    params: entries.map(([, value]) => value),
  };
}

// Emits a plain INSERT for local projection updates. The local execution
// boundary observes the resulting canonical rows; wire changes never contain
// this SQL.
export function buildInsertStatement(
  table: SyncTableName,
  row: Record<string, unknown>,
): LocalSqlStatement {
  return insertStatement(table, row, () => "");
}

// A plain INSERT plus the shared conflict clause. Used where a local action
// asserts desired state that may already exist (labels, task links).
export function buildUpsertStatement(
  table: SyncTableName,
  row: Record<string, unknown>,
): LocalSqlStatement {
  return insertStatement(table, row, (columns) => upsertClause(table, columns));
}

export function buildUpdateStatement(
  table: SyncTableName,
  keyColumn: string,
  keyValue: string,
  changes: Record<string, unknown>,
): LocalSqlStatement | null {
  const entries = rowEntries(table, changes);
  if (entries.length === 0) return null;
  return {
    sql: `UPDATE ${table} SET ${entries
      .map(([column]) => `${column} = ?`)
      .join(", ")} WHERE ${columnName(table, keyColumn)} = ?`,
    params: [...entries.map(([, value]) => value), keyValue],
  };
}

export function buildDeleteStatement(
  table: SyncTableName,
  keyColumn: string,
  keyValue: string,
): LocalSqlStatement {
  return {
    sql: `DELETE FROM ${table} WHERE ${columnName(table, keyColumn)} = ?`,
    params: [keyValue],
  };
}
