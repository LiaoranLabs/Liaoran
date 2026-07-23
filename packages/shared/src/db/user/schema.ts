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

// Canonical per-user SQLite schema. One database per Liaoran user; everything in this
// schema is owned by that user implicitly. Relationships are soft text
// references rather than SQL-level FKs so local-first sync can tolerate
// out-of-order rows and orphaned labels/contexts.

const timestamp = (name: string) => text(name);

// sqlite's `datetime('now')` produces "YYYY-MM-DD HH:MM:SS" with no
// timezone marker — UTC under the hood, but V8 parses non-ISO strings
// as local time, which makes every Date round-trip skew by the local
// offset. Use strftime to emit proper ISO with millisecond precision
// and a Z suffix so `new Date(value)` is unambiguous everywhere.
const isoNow = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

const uuid = (name: string) =>
  text(name).$defaultFn(() => crypto.randomUUID());

// === Projects ===

export const projects = sqliteTable("projects", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  backgroundUrl: text("background_url"),
  // pmAgentId references a bot user — bots are not modeled in the
  // per-user DB today, so kept as plain text.
  pmAgentId: text("pm_agent_id"),
  archivedAt: timestamp("archived_at"),
  status: text("status").notNull().default("active"),
  supportNotes: text("support_notes"),
  isSequential: integer("is_sequential").$type<0 | 1>(),
  isFocused: integer("is_focused").$type<0 | 1>(),
  // User-driven sort order across sidebars, pickers, and the mobile
  // pager. Lower numbers come first; NULL sorts last (legacy rows
  // before this column existed) and falls back to createdAt.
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
  // In the cloud-first product this becomes a workspace identifier
  // (git remote URL, R2 prefix, etc.) rather than an absolute path.
  // Stored as opaque text.
  path: text("path").notNull(),
  isDefault: integer("is_default").notNull().default(0),
  createdAt: timestamp("created_at").notNull().default(isoNow),
});

export const projectAgents = sqliteTable(
  "project_agents",
  {
    id: uuid("id").primaryKey(),
    projectId: text("project_id").notNull(),
    // agentId is a bot user id — see pmAgentId comment above.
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

// === Sections + tasks ===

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
  // "user" by default; reserved for future task kinds. Liaoran runs
  // use agent_tasks.kind instead of internal task rows.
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
  // JSON TaskTrigger; column named trigger_spec because TRIGGER is a
  // SQL keyword (identifiers are quoted everywhere, but why risk it).
  trigger: text("trigger_spec"),
  attachments: text("attachments"),
  checklist: text("checklist"),
  projectId: text("project_id"),
  sectionId: text("section_id"),
  parentTaskId: text("parent_task_id"),
  // assigneeId is a user (or bot) id; FK stripped — see file header.
  assigneeId: text("assignee_id"),
  blockerReason: text("blocker_reason"),
  blockedBy: text("blocked_by"),
  blocks: text("blocks"),
  orderNums: text("order_nums"),
  // Physical agent review-state columns stored directly in the canonical row.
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

// === Labels ===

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

// taskMembers stays as text userId — collaborator userIds are not
// resolvable in this DB. The legacy multi-user-per-DB model used a
// hard FK; per-user-D1 makes this a soft reference at best.
export const taskMembers = sqliteTable(
  "task_members",
  {
    taskId: text("task_id").notNull(),
    userId: text("user_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);

// === Comments + notifications ===

export const comments = sqliteTable("comments", {
  id: uuid("id").primaryKey(),
  taskId: text("task_id").notNull(),
  // userId is the comment author (human or bot user id).
  userId: text("user_id").notNull(),
  agentTaskId: text("agent_task_id"),
  text: text("text").notNull(),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});

// Per-user D1 means this table is implicitly owned by the DB owner —
// every row is a notification for them. `kind` discriminates the
// payload shape (see packages/shared/src/schemas/index.ts NotificationKind):
//   agent_run      → entityId = agent_tasks.id, payload snapshots run state
//   agent_comment  → entityId = comments.id, payload has preview/title
//   task_assigned  → entityId = tasks.id, payload has task title
//   mention        → entityId = comments.id, payload has preview/title
// Bell list reads this table directly (no joins) — emitters keep the
// payload snapshot fresh via updateAgentRunNotification on lifecycle
// transitions.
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

// === Agent runs ===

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

// Sandbox Task Workbench registry — one row per project workbench
// the user EXPLICITLY created (manual creation only; moved here from
// control D1 2026-07-06). Server-only: not part of the entity sync surface;
// clients read it via the sandbox API. Keyed by
// wb-<sha256(userId:projectId)> from agent/sandbox/provision.ts.
export const sandboxes = sqliteTable("sandboxes", {
  sandboxKey: text("sandbox_key").primaryKey(),
  projectId: text("project_id").notNull(),
  // No status column: liveness is probed, and provisioning failures
  // surface as thrown errors — a stored flag would only lie.
  // Serialized DirectoryBackup handle from createBackup(); null = no
  // snapshot yet (or Restart deliberately cleared it).
  backupJson: text("backup_json"),
  createdAt: timestamp("created_at").notNull(),
  lastUsedAt: timestamp("last_used_at").notNull(),
});

export const agentTasks = sqliteTable("agent_tasks", {
  id: uuid("id").primaryKey(),
  agentId: text("agent_id").notNull(),
  taskId: text("task_id"),
  kind: text("kind").notNull().default("execution"),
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

// === User preferences (per-user K/V) ===
//
// In apps/server, "users" lived in the same DB and we hung GTD-extra
// columns on the users table directly (onboardingCompletedAt, etc.).
// Per-user-D1 has no users table — the user identity lives in the
// control DB. Lightweight per-user prefs (the onboarding completion
// flag, dev resets, and similar K/V state) land in this opaque table
// so we don't have to round-trip the control DB for every flag flip.
export const userPreferences = sqliteTable("user_preferences", {
  key: text("key").primaryKey(),
  value: text("value"),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});

// === Agents (per-user dedicated table) ===
//
// apps/server stored agents as users rows with isBot=1 and a botConfig
// JSON blob. The cloud rebuild moves them into a dedicated per-user
// table — UserData SQLite already implies ownership, so we don't need
// the isBot/isAdmin/email-verified columns from the legacy users table.
// botConfig stores persona/systemPrompt/tools/thinkingLevel. Historical rows
// may still contain provider/model/ollamaBaseUrl, but Cloud ignores and lazily
// scrubs them; API responses project provider/model from server AI_PROVIDER.

export const agents = sqliteTable("agents", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  avatarUrl: text("avatar_url"),
  botConfig: text("bot_config"),
  createdAt: timestamp("created_at").notNull().default(isoNow),
  updatedAt: timestamp("updated_at").notNull().default(isoNow),
});
