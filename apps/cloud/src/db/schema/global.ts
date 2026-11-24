// Global authentication, billing, and push-registration tables.
import { sql } from "drizzle-orm";
import type { CatalogPricing } from "../../lib/ai-provider/pricing/catalog";
import {
  boolean,
  type AnyPgColumn,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/** Append only: compare with the latest row for a provider/model before inserting. */
export const aiModels = pgTable(
  "ai_models",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    pricing: jsonb("pricing").$type<CatalogPricing>().notNull(),
    source: text("source").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(
        sql`to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      ),
  },
  (t) => [
    index("ai_models_latest_idx").on(
      t.provider,
      t.model,
      t.createdAt.desc(),
      t.id.desc(),
    ),
  ],
);

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<"person" | "organization">().notNull().default("person"),
    email: text("email").unique(),
    ownerUserId: text("owner_user_id").references((): AnyPgColumn => user.id),
    emailVerified: boolean("email_verified").notNull().default(false),
    name: text("name").notNull(),
    image: text("image"),

    doId: text("do_id"),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    deletionRequestedAt: timestamp("deletion_requested_at", {
      withTimezone: true,
      mode: "date",
    }),
    deletionPurgeAfter: timestamp("deletion_purge_after", {
      withTimezone: true,
      mode: "date",
    }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
    deletionProcessingAt: timestamp("deletion_processing_at", {
      withTimezone: true,
      mode: "date",
    }),
    deletionEmail: text("deletion_email"),
    deletionNotifiedAt: timestamp("deletion_notified_at", {
      withTimezone: true,
      mode: "date",
    }),
    deletionAttemptedAt: timestamp("deletion_attempted_at", {
      withTimezone: true,
      mode: "date",
    }),
    deletionCompletedAt: timestamp("deletion_completed_at", {
      withTimezone: true,
      mode: "date",
    }),
  },
  (table) => [
    uniqueIndex("user_do_id_idx").on(table.doId),
    index("user_owner_idx").on(table.ownerUserId),
    check(
      "user_identity_check",
      sql`(${table.kind} = 'person' AND ${table.email} IS NOT NULL AND ${table.ownerUserId} IS NULL) OR (${table.kind} = 'organization' AND ${table.email} IS NULL AND ${table.ownerUserId} IS NOT NULL)`,
    ),
  ],
);

export const organizationMembers = pgTable(
  "organization_members",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").$type<"editor" | "viewer">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId] }),
    index("organization_members_user_idx").on(t.userId),
    check("organization_members_role_check", sql`${t.role} IN ('editor', 'viewer')`),
  ],
);

export const organizationInvitations = pgTable(
  "organization_invitations",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").$type<"editor" | "viewer">().notNull(),
    invitedBy: text("invited_by").notNull().references(() => user.id),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [
    index("organization_invitations_email_idx").on(t.email),
    index("organization_invitations_organization_idx").on(t.organizationId),
    uniqueIndex("organization_invitations_pending_idx")
      .on(t.organizationId, t.email)
      .where(sql`${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL`),
    check("organization_invitations_role_check", sql`${t.role} IN ('editor', 'viewer')`),
  ],
);

export const pushInstallations = pgTable(
  "push_installations",
  {
    id: text("id").notNull().unique(),
    deviceId: text("device_id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    platform: text("platform").notNull(),
    appVersion: text("app_version"),
    lastSeenAt: timestamp("last_seen_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    claimId: text("claim_id").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
  },
  (t) => [
    index("push_installations_user_idx").on(t.ownerUserId),
    uniqueIndex("push_installations_active_token_idx")
      .on(t.token)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", {
    withTimezone: true,
    mode: "date",
  }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
    withTimezone: true,
    mode: "date",
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
});

export const authRateLimits = pgTable("auth_rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  windowStart: timestamp("window_start", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
});

export const contentReports = pgTable(
  "content_reports",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    commentId: text("comment_id"),
    agentTaskId: text("agent_task_id"),
    reason: text("reason").notNull(),
    details: text("details").notNull(),
    content: text("content").notNull(),
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("content_reports_user_created_idx").on(t.userId, t.createdAt),
    index("content_reports_status_created_idx").on(t.status, t.createdAt),
  ],
);

export const userEntitlements = pgTable(
  "user_entitlements",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    currentPeriodStart: timestamp("current_period_start", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    currentPeriodEnd: timestamp("current_period_end", {
      withTimezone: true,
      mode: "date",
    }).notNull(),

    overrideJson: text("override_json"),
    stripeCustomerId: text("stripe_customer_id"),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
  },
  (t) => [
    uniqueIndex("user_entitlements_stripe_customer_idx").on(t.stripeCustomerId),
  ],
);

export const billingSubscriptions = pgTable(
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
    pendingProductId: text("pending_product_id"),
    plan: text("plan").notNull(),
    status: text("status").notNull(),
    currentPeriodStart: timestamp("current_period_start", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    currentPeriodEnd: timestamp("current_period_end", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    environment: text("environment").notNull(),
    store: text("store"),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    lifetime: boolean("lifetime").notNull().default(false),
    reconciledAt: timestamp("reconciled_at", {
      withTimezone: true,
      mode: "date",
    }),
    rawStatusJson: text("raw_status_json"),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
  },
  (t) => [
    uniqueIndex("billing_subscriptions_provider_subscription_idx").on(
      t.provider,
      t.providerSubscriptionId,
    ),
    index("billing_subscriptions_user_idx").on(t.userId),
    index("billing_subscriptions_provider_status_idx").on(t.provider, t.status),
    index("billing_subscriptions_period_end_idx").on(t.currentPeriodEnd),
  ],
);

export const billingSubscriptionPayments = pgTable(
  "billing_subscription_payments",
  {
    provider: text("provider").notNull(),
    providerTransactionId: text("provider_transaction_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    providerProductId: text("provider_product_id"),
    periodStart: timestamp("period_start", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    periodEnd: timestamp("period_end", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    amount: numeric("amount", { precision: 20, scale: 6, mode: "number" }),
    currency: text("currency"),
    environment: text("environment").notNull(),
    store: text("store"),
    refundedAt: timestamp("refunded_at", {
      withTimezone: true,
      mode: "date",
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerTransactionId] }),
    index("billing_subscription_payments_user_idx").on(t.userId, t.periodStart),
  ],
);
