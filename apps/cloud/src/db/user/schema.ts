import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  doublePrecision as real,
  bigint,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const timestamp = (name: string) => text(name);

const isoNow = sql`to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const tenantKey = () =>
  text("tenant_key")
    .notNull()
    .default(sql`current_setting('app.tenant_key')`);
const appRole = pgRole("liaoran_app").existing();
const tenantPolicy = () =>
  pgPolicy("tenant_isolation", {
    to: appRole,
    using: sql`tenant_key = (select current_setting('app.tenant_key', true))`,
    withCheck: sql`tenant_key = (select current_setting('app.tenant_key', true))`,
  });

const uuid = (name: string) => text(name).$defaultFn(() => crypto.randomUUID());

export const projects = pgTable(
  "projects",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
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
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const projectWorkspaces = pgTable(
  "project_workspaces",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    projectId: text("project_id").notNull(),
    name: text("name").notNull(),

    path: text("path").notNull(),
    isDefault: integer("is_default").notNull().default(0),
    createdAt: timestamp("created_at").notNull().default(isoNow),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const projectAgents = pgTable(
  "project_agents",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    projectId: text("project_id").notNull(),

    agentId: text("agent_id").notNull(),
    createdAt: timestamp("created_at").notNull().default(isoNow),
  },
  (table) => [
    tenantPolicy(),
    primaryKey({ columns: [table.tenantKey, table.id] }),
    uniqueIndex("project_agents_project_agent_idx").on(
      table.tenantKey,
      table.projectId,
      table.agentId,
    ),
  ],
).enableRLS();

export const sections = pgTable(
  "sections",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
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
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const tasks = pgTable(
  "tasks",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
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
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const labels = pgTable(
  "labels",
  {
    tenantKey: tenantKey(),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("label"),
    color: text("color"),
    orderNum: integer("order_num"),
    rev: integer("rev"),
    revBy: text("rev_by"),
    deletedAt: timestamp("deleted_at"),
    purgedAt: timestamp("purged_at"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.name] })],
).enableRLS();

export const taskLabels = pgTable(
  "task_labels",
  {
    tenantKey: tenantKey(),
    taskId: text("task_id").notNull(),
    labelName: text("label_name").notNull(),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.taskId, t.labelName] }),
  ],
).enableRLS();

export const taskMembers = pgTable(
  "task_members",
  {
    tenantKey: tenantKey(),
    taskId: text("task_id").notNull(),
    userId: text("user_id").notNull(),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.taskId, t.userId] }),
  ],
).enableRLS();

export const comments = pgTable(
  "comments",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    taskId: text("task_id").notNull(),

    userId: text("user_id").notNull(),
    agentTaskId: text("agent_task_id"),
    text: text("text").notNull(),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const notifications = pgTable(
  "notifications",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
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
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
    index("notifications_inbox_idx").on(
      t.tenantKey,
      t.dismissedAt,
      t.createdAt,
    ),
    index("notifications_entity_idx").on(t.tenantKey, t.kind, t.entityId),
    uniqueIndex("notifications_task_reminder_entity_unique_idx")
      .on(t.tenantKey, t.entityId)
      .where(sql`${t.kind} = 'task_reminder' AND ${t.entityId} IS NOT NULL`),
  ],
).enableRLS();

export const devicePushTokens = pgTable(
  "device_push_tokens",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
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
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
    uniqueIndex("device_push_tokens_token_idx").on(t.tenantKey, t.token),
    index("device_push_tokens_active_idx").on(
      t.tenantKey,
      t.revokedAt,
      t.lastSeenAt,
    ),
  ],
).enableRLS();

export const usagePeriods = pgTable(
  "usage_periods",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),
    aiCreditsUsed: real("ai_credits_used").notNull().default(0),
    aiInputTokens: bigint("ai_input_tokens", { mode: "number" })
      .notNull()
      .default(0),
    aiOutputTokens: bigint("ai_output_tokens", { mode: "number" })
      .notNull()
      .default(0),
    aiCacheReadTokens: bigint("ai_cache_read_tokens", { mode: "number" })
      .notNull()
      .default(0),
    aiCost: real("ai_cost").notNull().default(0),
    aiRunCount: integer("ai_run_count").notNull().default(0),
    workspaceBytesSnapshot: bigint("workspace_bytes_snapshot", {
      mode: "number",
    })
      .notNull()
      .default(0),
    workspaceSnapshotAt: timestamp("workspace_snapshot_at"),
    controlSnapshotSyncedAt: timestamp("control_snapshot_synced_at"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
    uniqueIndex("usage_periods_period_idx").on(
      t.tenantKey,
      t.periodStart,
      t.periodEnd,
    ),
  ],
).enableRLS();

export const sandboxes = pgTable(
  "sandboxes",
  {
    tenantKey: tenantKey(),
    sandboxKey: text("sandbox_key").notNull(),
    projectId: text("project_id").notNull(),

    backupJson: text("backup_json"),
    createdAt: timestamp("created_at").notNull(),
    lastUsedAt: timestamp("last_used_at").notNull(),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.sandboxKey] })],
).enableRLS();

export const agentTasks = pgTable(
  "agent_tasks",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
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
    totalInputTokens: bigint("total_input_tokens", { mode: "number" }).default(
      0,
    ),
    totalOutputTokens: bigint("total_output_tokens", {
      mode: "number",
    }).default(0),
    totalCacheReadTokens: bigint("total_cache_read_tokens", {
      mode: "number",
    }).default(0),
    totalCost: real("total_cost").default(0),
    creditsCharged: real("credits_charged").notNull().default(0),
    settledInputTokens: bigint("settled_input_tokens", { mode: "number" })
      .notNull()
      .default(0),
    settledOutputTokens: bigint("settled_output_tokens", { mode: "number" })
      .notNull()
      .default(0),
    settledCacheReadTokens: bigint("settled_cache_read_tokens", {
      mode: "number",
    })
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
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const userPreferences = pgTable(
  "user_preferences",
  {
    tenantKey: tenantKey(),
    key: text("key").notNull(),
    value: text("value"),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.key] })],
).enableRLS();

export const workspaceFileShares = pgTable(
  "workspace_file_shares",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    ownerUserId: text("owner_user_id").notNull(),
    path: text("path").notNull(),
    secretVerifier: text("secret_verifier").notNull(),
    createdAt: timestamp("created_at").notNull().default(isoNow),
  },
  (table) => [
    tenantPolicy(),
    primaryKey({ columns: [table.tenantKey, table.id] }),
    uniqueIndex("workspace_file_shares_owner_path_idx").on(
      table.tenantKey,
      table.ownerUserId,
      table.path,
    ),
  ],
).enableRLS();

export const agents = pgTable(
  "agents",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    name: text("name").notNull(),
    avatarUrl: text("avatar_url"),
    botConfig: text("bot_config"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const syncMeta = pgTable(
  "sync_meta",
  {
    tenantKey: tenantKey(),
    key: text("key").notNull(),
    value: text("value").notNull(),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.key] })],
).enableRLS();
export const syncOps = pgTable(
  "sync_ops",
  {
    tenantKey: tenantKey(),
    seq: bigint("seq", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    entity: text("entity").notNull(),
    syncKey: text("sync_key").notNull(),
    payloadJson: text("payload_json").notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (t) => [
    tenantPolicy(),
    uniqueIndex("sync_ops_tenant_key_idx").on(t.tenantKey, t.syncKey),
    index("sync_ops_tenant_seq_idx").on(t.tenantKey, t.seq),
  ],
).enableRLS();
