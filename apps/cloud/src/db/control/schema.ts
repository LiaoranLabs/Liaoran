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

// Better-Auth canonical tables (singular names per BA convention).
// Step 5 wires Better-Auth's runtime against this schema unchanged.

export const user = sqliteTable(
  "user",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    emailVerified: integer("email_verified", { mode: "boolean" })
      .notNull()
      .default(false),
    name: text("name").notNull(),
    image: text("image"),
    // idFromName(user.id).toString() for this user's UserData DO. Persisted
    // so DO-id → user attribution is an indexed lookup (O(page)) instead of
    // hashing every user. Nullable until backfilled / set at provision.
    doId: text("do_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [uniqueIndex("user_do_id_idx").on(table.doId)],
);

// One authoritative owner per native app installation. Per-user push-token
// rows are delivery metadata/caches; this control-plane row decides whether a
// token may actually receive a user's notifications after an account switch.
export const pushInstallationOwners = sqliteTable(
  "push_installation_owners",
  {
    deviceId: text("device_id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    currentToken: text("current_token").notNull(),
    claimId: text("claim_id").notNull(),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("push_installation_owners_user_idx").on(t.ownerUserId),
    uniqueIndex("push_installation_owners_active_token_idx")
      .on(t.currentToken)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", {
    mode: "timestamp_ms",
  }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", {
    mode: "timestamp_ms",
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const userEntitlements = sqliteTable("user_entitlements", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  plan: text("plan").notNull().default("free"),
  currentPeriodStart: integer("current_period_start", {
    mode: "timestamp_ms",
  }).notNull(),
  currentPeriodEnd: integer("current_period_end", {
    mode: "timestamp_ms",
  }).notNull(),
  // Admin override blob: {"plan"?: "pro"|"max", aiCredits?, workspaceBytes?,
  // maxFileBytes?}. "plan" is a floor applied at read time: the `plan`
  // column above stays subscription-derived (webhook-written) and
  // resolveUserEntitlement returns max(plan, override plan), so webhook
  // recomputes cannot revert an admin grant.
  overrideJson: text("override_json"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const billingSubscriptions = sqliteTable(
  "billing_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerCustomerId: text("provider_customer_id"),
    providerSubscriptionId: text("provider_subscription_id").notNull(),
    providerProductId: text("provider_product_id"),
    plan: text("plan").notNull(),
    status: text("status").notNull(),
    currentPeriodStart: integer("current_period_start", {
      mode: "timestamp_ms",
    }).notNull(),
    currentPeriodEnd: integer("current_period_end", {
      mode: "timestamp_ms",
    }).notNull(),
    environment: text("environment").notNull(),
    rawStatusJson: text("raw_status_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("billing_subscriptions_provider_subscription_idx").on(
      t.provider,
      t.providerSubscriptionId,
    ),
    index("billing_subscriptions_user_idx").on(t.userId),
    index("billing_subscriptions_provider_status_idx").on(
      t.provider,
      t.status,
    ),
    index("billing_subscriptions_period_end_idx").on(t.currentPeriodEnd),
  ],
);

export const billingProviderEvents = sqliteTable(
  "billing_provider_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    processedAt: integer("processed_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.provider, t.eventId],
    }),
  ],
);

export const userUsageSnapshots = sqliteTable(
  "user_usage_snapshots",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    periodStart: integer("period_start", {
      mode: "timestamp_ms",
    }).notNull(),
    periodEnd: integer("period_end", {
      mode: "timestamp_ms",
    }).notNull(),
    plan: text("plan").notNull(),
    aiCreditsUsed: real("ai_credits_used").notNull().default(0),
    aiInputTokens: integer("ai_input_tokens").notNull().default(0),
    aiOutputTokens: integer("ai_output_tokens").notNull().default(0),
    aiCacheReadTokens: integer("ai_cache_read_tokens").notNull().default(0),
    aiCost: real("ai_cost").notNull().default(0),
    aiRunCount: integer("ai_run_count").notNull().default(0),
    workspaceBytesSnapshot: integer("workspace_bytes_snapshot")
      .notNull()
      .default(0),
    workspaceSnapshotAt: integer("workspace_snapshot_at", {
      mode: "timestamp_ms",
    }),
    syncedAt: integer("synced_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.userId, t.periodStart, t.periodEnd],
    }),
    index("user_usage_snapshots_period_idx").on(t.periodStart, t.periodEnd),
    index("user_usage_snapshots_plan_idx").on(t.plan),
  ],
);
