import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";






const timestamp = (name: string) => text(name);






const isoNow = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

const uuid = (name: string) =>
  text(name).$defaultFn(() => crypto.randomUUID());



export const projects = sqliteTable("projects", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  backgroundUrl: text("background_url"),


  pmAgentId: text("pm_agent_id"),
  archivedAt: timestamp("archived_at"),
  status: text("status").notNull().default("active"),
  supportNotes: text("support_notes"),
  isSequential: integer("is_sequential").$type<0 | 1>(),
  isFocused: integer("is_focused").$type<0 | 1>(),



  orderNum: integer("order_num"),
  rev: integer("rev"),
  revBy: text("rev_by"),
  deletedAt: timestamp("deleted_at"),
  purgedAt: timestamp("purged_at"),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});

export const projectWorkspaces = sqliteTable("project_workspaces", {
  id: uuid("id").primaryKey(),
  projectId: text("project_id").notNull(),
  name: text("name").notNull(),



  path: text("path").notNull(),
  isDefault: integer("is_default").notNull().default(0),
  createdAt: timestamp("created_at").notNull().default(isoNow),
});

export const projectAgents = sqliteTable(
  "project_agents",
  {
    id: uuid("id").primaryKey(),
    projectId: text("project_id").notNull(),

    agentId: text("agent_id").notNull(),
    createdAt: timestamp("created_at").notNull().default(isoNow),
  },
  (table) => [
    uniqueIndex("project_agents_project_agent_idx").on(
      table.projectId,
      table.agentId,
    ),
  ],
);



export const sections = sqliteTable("sections", {
  id: uuid("id").primaryKey(),
  projectId: text("project_id").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  orderNum: integer("order_num"),
  isCollapsed: integer("is_collapsed").$type<0 | 1>(),
  rev: integer("rev"),
  revBy: text("rev_by"),
  archivedAt: timestamp("archived_at"),
  purgedAt: timestamp("purged_at"),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});

export const tasks = sqliteTable("tasks", {
  id: uuid("id").primaryKey(),
  title: text("title").notNull(),
  status: text("status").notNull().default("inbox"),


  kind: text("kind").notNull().default("user"),
  description: text("description"),
  priority: text("priority"),
  energyLevel: text("energy_level"),
  timeEstimate: text("time_estimate"),
  isFocusedToday: integer("is_focused_today").$type<0 | 1>(),
  dueDate: timestamp("due_date"),
  startDate: timestamp("start_date"),
  reviewAt: timestamp("review_at"),
  completedAt: timestamp("completed_at"),
  recurrence: text("recurrence"),


  trigger: text("trigger_spec"),
  attachments: text("attachments"),
  checklist: text("checklist"),
  projectId: text("project_id"),
  sectionId: text("section_id"),
  parentTaskId: text("parent_task_id"),

  assigneeId: text("assignee_id"),
  blockerReason: text("blocker_reason"),
  blockedBy: text("blocked_by"),
  blocks: text("blocks"),
  orderNums: text("order_nums"),

  agentLastRunId: text("agent_last_run_id"),
  agentLastTouchedAt: timestamp("agent_last_touched_at"),
  agentReviewedAt: timestamp("agent_reviewed_at"),
  rev: integer("rev"),
  revBy: text("rev_by"),
  archivedAt: timestamp("archived_at"),
  deletedAt: timestamp("deleted_at"),
  purgedAt: timestamp("purged_at"),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});



export const labels = sqliteTable("labels", {
  name: text("name").primaryKey(),
  kind: text("kind").notNull().default("label"),
  color: text("color"),
  orderNum: integer("order_num"),
  rev: integer("rev"),
  revBy: text("rev_by"),
  deletedAt: timestamp("deleted_at"),
  purgedAt: timestamp("purged_at"),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});

export const taskLabels = sqliteTable(
  "task_labels",
  {
    taskId: text("task_id").notNull(),
    labelName: text("label_name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.labelName] })],
);




export const taskMembers = sqliteTable(
  "task_members",
  {
    taskId: text("task_id").notNull(),
    userId: text("user_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);



export const comments = sqliteTable("comments", {
  id: uuid("id").primaryKey(),
  taskId: text("task_id").notNull(),

  userId: text("user_id").notNull(),
  agentTaskId: text("agent_task_id"),
  text: text("text").notNull(),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});











export const notifications = sqliteTable(
  "notifications",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    taskId: text("task_id"),
    entityId: text("entity_id"),
    actorId: text("actor_id"),
    payload: text("payload"),
    readAt: timestamp("read_at"),
    dismissedAt: timestamp("dismissed_at"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
  },
  (t) => [
    index("notifications_inbox_idx").on(t.dismissedAt, t.createdAt),
    index("notifications_entity_idx").on(t.kind, t.entityId),
    uniqueIndex("notifications_task_reminder_entity_unique_idx")
      .on(t.entityId)
      .where(sql`${t.kind} = 'task_reminder' AND ${t.entityId} IS NOT NULL`),
  ],
);

export const devicePushTokens = sqliteTable(
  "device_push_tokens",
  {
    id: uuid("id").primaryKey(),
    token: text("token").notNull(),
    platform: text("platform").notNull(),
    deviceId: text("device_id"),
    claimId: text("claim_id"),
    appVersion: text("app_version"),
    lastSeenAt: timestamp("last_seen_at").notNull().default(isoNow),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [
    uniqueIndex("device_push_tokens_token_idx").on(t.token),
    index("device_push_tokens_active_idx").on(t.revokedAt, t.lastSeenAt),
  ],
);



export const usagePeriods = sqliteTable(
  "usage_periods",
  {
    id: uuid("id").primaryKey(),
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),
    aiCreditsUsed: real("ai_credits_used").notNull().default(0),
    aiInputTokens: integer("ai_input_tokens").notNull().default(0),
    aiOutputTokens: integer("ai_output_tokens").notNull().default(0),
    aiCacheReadTokens: integer("ai_cache_read_tokens").notNull().default(0),
    aiCost: real("ai_cost").notNull().default(0),
    aiRunCount: integer("ai_run_count").notNull().default(0),
    workspaceBytesSnapshot: integer("workspace_bytes_snapshot")
      .notNull()
      .default(0),
    workspaceSnapshotAt: timestamp("workspace_snapshot_at"),
    controlSnapshotSyncedAt: timestamp("control_snapshot_synced_at"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [uniqueIndex("usage_periods_period_idx").on(t.periodStart, t.periodEnd)],
);






export const sandboxes = sqliteTable("sandboxes", {
  sandboxKey: text("sandbox_key").primaryKey(),
  projectId: text("project_id").notNull(),




  backupJson: text("backup_json"),
  createdAt: timestamp("created_at").notNull(),
  lastUsedAt: timestamp("last_used_at").notNull(),
});

export const agentTasks = sqliteTable("agent_tasks", {
  id: uuid("id").primaryKey(),
  agentId: text("agent_id").notNull(),
  taskId: text("task_id"),
  kind: text("kind").notNull().default("task"),
  triggerCommentId: text("trigger_comment_id"),
  status: text("status").notNull().default("pending"),
  summary: text("summary"),
  runSummary: text("run_summary"),
  error: text("error"),
  logs: text("logs"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  totalInputTokens: integer("total_input_tokens").default(0),
  totalOutputTokens: integer("total_output_tokens").default(0),
  totalCacheReadTokens: integer("total_cache_read_tokens").default(0),
  totalCost: real("total_cost").default(0),
  creditsCharged: real("credits_charged").notNull().default(0),
  settledInputTokens: integer("settled_input_tokens").notNull().default(0),
  settledOutputTokens: integer("settled_output_tokens").notNull().default(0),
  settledCacheReadTokens: integer("settled_cache_read_tokens")
    .notNull()
    .default(0),
  settledCost: real("settled_cost").notNull().default(0),
  usageSettledAt: timestamp("usage_settled_at"),
  usageUpdatedAt: timestamp("usage_updated_at"),
  turnCount: integer("turn_count").default(0),
  modelId: text("model_id"),
  contextWindow: integer("context_window"),
  resumeFromTaskId: text("resume_from_task_id"),
  createdAt: timestamp("created_at").notNull().default(isoNow),
});









export const userPreferences = sqliteTable("user_preferences", {
  key: text("key").primaryKey(),
  value: text("value"),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});

export const workspaceFileShares = sqliteTable(
  "workspace_file_shares",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: text("owner_user_id").notNull(),
    path: text("path").notNull(),
    fileSize: integer("file_size").notNull(),
    fileUpdatedAt: integer("file_updated_at").notNull(),
    fileRevision: text("file_revision").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    revokedAt: timestamp("revoked_at"),
  },
  (table) => [
    index("workspace_file_shares_path_idx").on(table.path, table.revokedAt),
    uniqueIndex("workspace_file_shares_one_active_path_idx")
      .on(table.ownerUserId, table.path)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);











export const agents = sqliteTable("agents", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  avatarUrl: text("avatar_url"),
  botConfig: text("bot_config"),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});
