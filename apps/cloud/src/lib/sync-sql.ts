import { SYNC_BOOTSTRAP_TABLES, type SqlParam } from "@liaoran/shared";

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

const FORBIDDEN_SQL_PATTERN =
  /\b(attach|detach|pragma|vacuum|create|alter|drop|truncate|reindex|analyze)\b/i;

export class SyncSqlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncSqlValidationError";
  }
}

export function getMutationTable(sql: string): string | null {
  const trimmed = sql.trim();
  const match =
    /^insert\s+into\s+"?([a-zA-Z_][\w]*)"?/i.exec(trimmed) ??
    /^update\s+"?([a-zA-Z_][\w]*)"?/i.exec(trimmed) ??
    /^delete\s+from\s+"?([a-zA-Z_][\w]*)"?/i.exec(trimmed);
  return match?.[1] ?? null;
}

export function isUserSyncMutationSql(sql: string): boolean {
  const table = getMutationTable(sql);
  return !!table && USER_SYNC_TABLES.has(table);
}

export function assertSyncSqlAllowed(sql: string): void {
  const trimmed = sql.trim();
  if (!trimmed) throw new SyncSqlValidationError("SQL statement is empty");
  if (trimmed.includes(";")) {
    throw new SyncSqlValidationError("SQL op must contain one statement");
  }
  if (FORBIDDEN_SQL_PATTERN.test(trimmed)) {
    throw new SyncSqlValidationError("SQL op contains a forbidden statement");
  }
  if (/\b(user_oplog|sync_meta)\b/i.test(trimmed)) {
    throw new SyncSqlValidationError("SQL op cannot write sync metadata");
  }
  const table = getMutationTable(trimmed);
  if (!table || !USER_SYNC_TABLES.has(table)) {
    throw new SyncSqlValidationError(
      `SQL op targets an unsupported table: ${table ?? "unknown"}`,
    );
  }
}
