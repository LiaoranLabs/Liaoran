import type { SqlStatementSyncPayload } from "../sync/oplog.ts";

export type SyncTableName =
  | "projects"
  | "sections"
  | "tasks"
  | "labels"
  | "task_labels"
  | "comments"
  | "notifications";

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
