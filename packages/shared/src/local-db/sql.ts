import type {
  SqlStatementSyncPayload,
  SyncBootstrapTable,
} from "../sync/oplog.ts";

// Derived from SYNC_BOOTSTRAP_TABLES so upsert canonicalization can only
// ever apply to synced tables — INSERTs into anything else (and every
// non-INSERT statement) pass through canonicalizeInsertStatement untouched.
export type SyncTableName = SyncBootstrapTable;

// Canonical PK map for every synced table. The cloud sync engine consumes
// this too (snapshot diffing in apps/cloud/src/sync/user-data.ts), so
// client-generated and server-canonicalized upserts stay byte-identical.
export const SYNC_PRIMARY_KEYS: Record<SyncTableName, readonly string[]> = {
  projects: ["id"],
  sections: ["id"],
  tasks: ["id"],
  labels: ["name"],
  task_labels: ["task_id", "label_name"],
  comments: ["id"],
  notifications: ["id"],
};

const COLUMN_MAP: Record<string, string> = {
  projectId: "project_id",
  backgroundUrl: "background_url",
  pmAgentId: "pm_agent_id",
  archivedAt: "archived_at",
  supportNotes: "support_notes",
  isSequential: "is_sequential",
  isFocused: "is_focused",
  orderNum: "order_num",
  deletedAt: "deleted_at",
  purgedAt: "purged_at",
  createdAt: "created_at",
  updatedAt: "updated_at",
  isCollapsed: "is_collapsed",
  energyLevel: "energy_level",
  timeEstimate: "time_estimate",
  isFocusedToday: "is_focused_today",
  dueDate: "due_date",
  startDate: "start_date",
  reviewAt: "review_at",
  completedAt: "completed_at",
  sectionId: "section_id",
  parentTaskId: "parent_task_id",
  assigneeId: "assignee_id",
  blockerReason: "blocker_reason",
  blockedBy: "blocked_by",
  orderNums: "order_nums",
  clarifyLastRunId: "clarify_last_run_id",
  clarifyLastTouchedAt: "clarify_last_touched_at",
  clarifyReviewedAt: "clarify_reviewed_at",
  taskId: "task_id",
  labelName: "label_name",
  userId: "user_id",
  agentTaskId: "agent_task_id",
  entityId: "entity_id",
  actorId: "actor_id",
  readAt: "read_at",
  dismissedAt: "dismissed_at",
};

function columnName(key: string): string {
  return COLUMN_MAP[key] ?? key;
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

function rowEntries(row: Record<string, unknown>) {
  return Object.entries(row)
    .filter(([key, value]) => key !== "role" && value !== undefined)
    .map(([key, value]) => [columnName(key), sqlParam(value)] as const);
}

export function upsertClause(
  table: SyncTableName,
  columns: readonly string[],
): string {
  const primaryKeys = SYNC_PRIMARY_KEYS[table];
  const updateColumns = columns.filter((column) => !primaryKeys.includes(column));
  const conflict = primaryKeys.join(", ");
  if (updateColumns.length === 0) {
    return ` ON CONFLICT(${conflict}) DO NOTHING`;
  }
  return ` ON CONFLICT(${conflict}) DO UPDATE SET ${updateColumns
    .map((column) => `${column} = excluded.${column}`)
    .join(", ")}`;
}

// Emits a plain INSERT: upsert semantics are applied silently at the
// execution boundaries instead — canonicalizeInsertStatement runs on local
// apply (sync-runtime enqueue, sequenced replay, syncTaskSnapshot) and on
// cloud ingest — so sync payloads never carry ON CONFLICT clauses.
export function buildInsertStatement(
  table: SyncTableName,
  row: Record<string, unknown>,
): SqlStatementSyncPayload {
  const entries = rowEntries(row);
  if (entries.length === 0) {
    throw new Error(`Cannot build empty INSERT for ${table}`);
  }
  const columns = entries.map(([column]) => column);
  return {
    sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns
      .map(() => "?")
      .join(", ")})`,
    params: entries.map(([, value]) => value),
  };
}

const INSERT_VALUES_RE =
  /^\s*insert\s+(?:or\s+(?:abort|fail|ignore|replace|rollback)\s+)?into\s+(?<table>"[^"]+"|`[^`]+`|\[[^\]]+\]|[a-zA-Z_][\w$]*)\s*\((?<columns>[^)]+)\)\s*values\s*\([\s\S]*\)\s*(?<tail>.*)$/i;

// A plain single-row INSERT ... VALUES reads nothing beyond FK checks, so
// the sync validator can skip plan-portability analysis for this shape.
export function isSimpleInsertValuesSql(sql: string): boolean {
  return INSERT_VALUES_RE.test(sql) && !/\bselect\b/i.test(sql);
}

export function canonicalizeInsertStatement(
  statement: SqlStatementSyncPayload,
): SqlStatementSyncPayload {
  const match = INSERT_VALUES_RE.exec(statement.sql);
  if (!match?.groups) return statement;
  const table = normalizeIdentifier(match.groups.table);
  if (!isSyncTableName(table)) return statement;
  const tail = match.groups.tail.trim();
  if (/\bon\s+conflict\b/i.test(tail)) return statement;
  if (tail && tail !== ";") return statement;
  const columns = match.groups.columns
    .split(",")
    .map((column) => normalizeIdentifier(column))
    .filter((column) => column.length > 0);
  if (columns.length === 0) return statement;
  const baseSql = statement.sql.trim().replace(/;\s*$/, "");
  return {
    ...statement,
    sql: `${baseSql}${upsertClause(table, columns)}`,
  };
}

function normalizeIdentifier(identifier: string): string {
  const trimmed = identifier.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replaceAll('""', '"').toLowerCase();
  }
  if (trimmed.startsWith("`") && trimmed.endsWith("`")) {
    return trimmed.slice(1, -1).replaceAll("``", "`").toLowerCase();
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed.slice(1, -1).toLowerCase();
  }
  return trimmed.toLowerCase();
}

function isSyncTableName(table: string): table is SyncTableName {
  return table in SYNC_PRIMARY_KEYS;
}

export function buildUpdateStatement(
  table: SyncTableName,
  keyColumn: string,
  keyValue: string,
  changes: Record<string, unknown>,
): SqlStatementSyncPayload | null {
  const entries = rowEntries(changes);
  if (entries.length === 0) return null;
  return {
    sql: `UPDATE ${table} SET ${entries
      .map(([column]) => `${column} = ?`)
      .join(", ")} WHERE ${columnName(keyColumn)} = ?`,
    params: [...entries.map(([, value]) => value), keyValue],
  };
}

export function buildDeleteStatement(
  table: SyncTableName,
  keyColumn: string,
  keyValue: string,
): SqlStatementSyncPayload {
  return {
    sql: `DELETE FROM ${table} WHERE ${columnName(keyColumn)} = ?`,
    params: [keyValue],
  };
}
