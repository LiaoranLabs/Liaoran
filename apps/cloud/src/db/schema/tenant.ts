import { sql } from "drizzle-orm";
import type { AiUsageCost } from "../../lib/ai-provider/pricing/calculate";
import type { DecisionDebugRecord } from "../../lib/decision";
import {
  bigint,
  check,
  index,
  integer,
  numeric,
  jsonb,
  timestamp as pgTimestamp,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  doublePrecision as real,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const timestamp = (name: string) => text(name);

const isoNow = sql`to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

// Every tenant key contains user.id; Durable Object IDs are routing metadata only.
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
    time: text("time"),
    timezone: text("timezone"),
    alarmEnabled: integer("alarm_enabled").$type<0 | 1>(),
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

export const usagePeriods = pgTable(
  "usage_periods",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),
    aiCreditsUsed: real("ai_credits_used").notNull().default(0),
    aiPurchasedCreditsUsed: real("ai_purchased_credits_used")
      .notNull()
      .default(0),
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
    aiDecisionCount: integer("ai_decision_count").notNull().default(0),
    aiDecisionCost: real("ai_decision_cost").notNull().default(0),
    aiDecisionMarkedUpCost: real("ai_decision_marked_up_cost")
      .notNull()
      .default(0),
    aiDecisionCredits: real("ai_decision_credits").notNull().default(0),
    workspaceBytesSnapshot: bigint("workspace_bytes_snapshot", {
      mode: "number",
    })
      .notNull()
      .default(0),
    workspaceSnapshotAt: timestamp("workspace_snapshot_at"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
    pgPolicy("backoffice_usage_read", {
      for: "select",
      to: appRole,
      using: sql`(select current_setting('app.backoffice_usage_read', true)) = 'on'`,
    }),
    uniqueIndex("usage_periods_period_idx").on(
      t.tenantKey,
      t.periodStart,
      t.periodEnd,
    ),
  ],
).enableRLS();

const creditAmount = (name: string) =>
  numeric(name, { precision: 20, scale: 6, mode: "number" })
    .notNull()
    .default(0);

export const creditWallets = pgTable(
  "credit_wallets",
  {
    tenantKey: tenantKey().primaryKey(),
    balance: creditAmount("balance"),
    granted: creditAmount("granted"),
    used: creditAmount("used"),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  () => [tenantPolicy()],
).enableRLS();

export const creditTopups = pgTable(
  "credit_topups",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    checkoutSessionId: text("checkout_session_id"),
    paymentIntentId: text("payment_intent_id"),
    status: text("status").notNull().default("pending"),
    appliedCents: integer("applied_cents").notNull().default(0),
    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    updatedAt: timestamp("updated_at").notNull().default(isoNow),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
    uniqueIndex("credit_topups_session_idx").on(t.checkoutSessionId),
    uniqueIndex("credit_topups_payment_idx").on(t.paymentIntentId),
    check(
      "credit_topups_amount_check",
      sql`${t.amountCents} between 500 and 100000`,
    ),
  ],
).enableRLS();

export const creditTransactions = pgTable(
  "credit_transactions",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    topupId: text("topup_id"),
    periodId: text("period_id"),
    kind: text("kind").notNull(),
    amount: creditAmount("amount"),
    balance: creditAmount("balance"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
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
    totalInputTokens: bigint("total_input_tokens", {
      mode: "number",
    }).default(0),
    totalOutputTokens: bigint("total_output_tokens", {
      mode: "number",
    }).default(0),
    totalCacheReadTokens: bigint("total_cache_read_tokens", {
      mode: "number",
    }).default(0),
    totalCost: real("total_cost").default(0),
    creditsCharged: real("credits_charged").notNull().default(0),
    creditMultiplier: real("credit_multiplier"),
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
    deletedAt: timestamp("deleted_at"),
  },
  (t) => [tenantPolicy(), primaryKey({ columns: [t.tenantKey, t.id] })],
).enableRLS();

export const aiUsageCosts = pgTable(
  "ai_usage_costs",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    agentTaskId: text("agent_task_id"),
    decisionId: text("decision_id"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    costUsd: real("cost_usd"),
    pricing: jsonb("pricing").$type<AiUsageCost>().notNull(),
    createdAt: timestamp("created_at").notNull().default(isoNow),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
    index("ai_usage_costs_agent_task_idx").on(t.tenantKey, t.agentTaskId),
    uniqueIndex("ai_usage_costs_decision_idx").on(t.tenantKey, t.decisionId),
    check(
      "ai_usage_costs_owner_check",
      sql`(${t.agentTaskId} IS NOT NULL) <> (${t.decisionId} IS NOT NULL)`,
    ),
  ],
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

export const syncTenantState = pgTable(
  "sync_tenant_state",
  {
    tenantKey: tenantKey().primaryKey(),
    protocolVersion: integer("protocol_version").notNull(),
    generation: text("generation").notNull(),
    headPosition: bigint("head_position", { mode: "number" })
      .notNull()
      .default(0),
    retainedAfter: bigint("retained_after", { mode: "number" })
      .notNull()
      .default(0),
    lastPrunedAt: pgTimestamp("last_pruned_at", { withTimezone: true }),
    agentCursors: jsonb("agent_cursors")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
  },
  (t) => [
    tenantPolicy(),
    check(
      "sync_tenant_state_positions_check",
      sql`${t.headPosition} >= ${t.retainedAfter} AND ${t.retainedAfter} >= 0`,
    ),
    check(
      "sync_tenant_state_agent_cursors_check",
      sql`jsonb_typeof(${t.agentCursors}) = 'object'`,
    ),
  ],
).enableRLS();
/** Ordered canonical changes; tenant scope is enforced by RLS. */
export const syncEntityChanges = pgTable(
  "sync_entity_changes",
  {
    tenantKey: tenantKey(),
    position: bigint("position", { mode: "bigint" })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    entity: text("entity").notNull(),
    recordId: text("record_id").notNull(),
    changeKind: text("change_kind")
      .$type<"insert" | "update" | "delete">()
      .notNull(),
    document: jsonb("document").$type<Record<string, unknown>>().notNull(),
    sourceClientId: text("source_client_id"),
    mutationId: text("mutation_id"),
    recordedAt: pgTimestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    tenantPolicy(),
    check(
      "sync_entity_changes_kind_check",
      sql`${t.changeKind} IN ('insert', 'update', 'delete')`,
    ),
    check(
      "sync_entity_changes_origin_check",
      sql`(${t.sourceClientId} IS NULL) = (${t.mutationId} IS NULL)`,
    ),
    index("sync_entity_changes_record_idx").on(
      t.tenantKey,
      t.entity,
      t.recordId,
      t.position,
    ),
    index("sync_entity_changes_position_idx").on(t.tenantKey, t.position),
    uniqueIndex("sync_entity_changes_origin_unique").on(
      t.tenantKey,
      t.sourceClientId,
      t.mutationId,
    ),
  ],
).enableRLS();

// Acknowledgements survive action-log GC. Each stable atomic group is replayed
// as a unit, and transaction identities cannot be reused in another group.
export const syncBatchReceipts = pgTable(
  "sync_batch_receipts",
  {
    tenantKey: tenantKey(),
    clientId: text("client_id").notNull(),
    batchId: text("batch_id").notNull(),
    operationIds: text("operation_ids").array().notNull(),
    requestHash: text("request_hash").notNull(),
    generation: text("generation").notNull(),
    ackPosition: bigint("ack_position", { mode: "number" }).notNull(),
    acceptedAt: pgTimestamp("accepted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.clientId, t.batchId] }),
    check("sync_batch_receipts_position_check", sql`${t.ackPosition} >= 0`),
    check(
      "sync_batch_receipts_operations_check",
      sql`cardinality(${t.operationIds}) > 0`,
    ),
    index("sync_batch_receipts_operations_idx").using("gin", t.operationIds),
  ],
).enableRLS();

/** Decision attempts have their own idempotency key and never create Agent runs. */
export const aiDecisions = pgTable(
  "ai_decisions",
  {
    tenantKey: tenantKey(),
    id: uuid("id").notNull(),
    taskId: text("task_id").notNull(),
    triggerAt: timestamp("trigger_at").notNull(),
    inputHash: text("input_hash").notNull(),
    rulesVersion: text("rules_version").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    responseModel: text("response_model"),
    status: text("status")
      .$type<"pending" | "completed" | "failed" | "unpriced">()
      .notNull()
      .default("pending"),
    action: text("action")
      .$type<"run" | "skip" | "test" | "pending" | "error">()
      .notNull()
      .default("pending"),
    answer: jsonb("answer").$type<unknown>(),
    debug: jsonb("debug").$type<DecisionDebugRecord>(),
    costUsd: real("cost_usd"),
    creditsCharged: real("credits_charged"),
    reason: text("reason"),
    createdAt: timestamp("created_at").notNull().default(isoNow),
    completedAt: timestamp("completed_at"),
  },
  (t) => [
    tenantPolicy(),
    primaryKey({ columns: [t.tenantKey, t.id] }),
    uniqueIndex("ai_decisions_trigger_idx").on(
      t.tenantKey,
      t.taskId,
      t.triggerAt,
    ),
  ],
).enableRLS();
