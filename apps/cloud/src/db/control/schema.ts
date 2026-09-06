import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  doublePrecision as real,
  bigint,
  timestamp,
  boolean,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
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
  },
  (table) => [uniqueIndex("user_do_id_idx").on(table.doId)],
);

export const pushInstallationOwners = pgTable(
  "push_installation_owners",
  {
    deviceId: text("device_id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    currentToken: text("current_token").notNull(),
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
    index("push_installation_owners_user_idx").on(t.ownerUserId),
    uniqueIndex("push_installation_owners_active_token_idx")
      .on(t.currentToken)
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

export const userEntitlements = pgTable("user_entitlements", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  plan: text("plan").notNull().default("free"),
  currentPeriodStart: timestamp("current_period_start", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
  currentPeriodEnd: timestamp("current_period_end", {
    withTimezone: true,
    mode: "date",
  }).notNull(),

  overrideJson: text("override_json"),
  createdAt: timestamp("created_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
    mode: "date",
  }).notNull(),
});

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

export const billingProviderEvents = pgTable(
  "billing_provider_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    processedAt: timestamp("processed_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.provider, t.eventId],
    }),
  ],
);

export const userUsageSnapshots = pgTable(
  "user_usage_snapshots",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    periodStart: timestamp("period_start", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    periodEnd: timestamp("period_end", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    plan: text("plan").notNull(),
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
    workspaceSnapshotAt: timestamp("workspace_snapshot_at", {
      withTimezone: true,
      mode: "date",
    }),
    syncedAt: timestamp("synced_at", {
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
  },
  (t) => [
    primaryKey({
      columns: [t.userId, t.periodStart, t.periodEnd],
    }),
    index("user_usage_snapshots_period_idx").on(t.periodStart, t.periodEnd),
    index("user_usage_snapshots_plan_idx").on(t.plan),
  ],
);
