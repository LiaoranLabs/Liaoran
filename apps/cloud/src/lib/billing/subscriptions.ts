import {
  ACTIVE_SUBSCRIPTION_STATUSES,
  type BillingInterval,
  type BillingPlan,
  type BillingSubscriptionSummary,
} from "@liaoran/shared";
import { eq, lte } from "drizzle-orm";
import type { PostgresBinding } from "../../db";
import { createGlobalDb } from "../../db";
import { PostgresStore } from "../../db/postgres";

import * as globalSchema from "../../db/schema/global";
import {
  stripePriceForLookupKey,
  type StripeBillingConfig,
} from "./stripe-config";
import {
  isActivePaidSubscription,
  isWithinPaidPeriod,
  parseSubscriptionPlan,
  selectActivePaidSubscription,
} from "./subscription-state";

export interface BillingSubscriptionSnapshot {
  provider: "stripe" | "revenuecat";
  userId: string;
  providerCustomerId: string | null;
  providerSubscriptionId: string;
  providerProductId: string | null;
  plan: BillingPlan;
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  environment: string;
  store?: string | null;
  cancelAtPeriodEnd?: boolean;
  lifetime?: boolean;
  observedAt: Date;
  rawStatusJson?: string | null;
}

export type BillingSubscriptionRow = Omit<
  typeof globalSchema.billingSubscriptions.$inferSelect,
  "rawStatusJson"
>;

type StripePrices = Pick<StripeBillingConfig, "priceLookupKeys"> | null;

function billingInterval(
  row: BillingSubscriptionRow,
  stripePrices?: StripePrices,
): BillingInterval | null {
  if (row.provider !== "stripe" || !stripePrices) return null;
  return (
    stripePriceForLookupKey(stripePrices, row.providerProductId)?.interval ??
    null
  );
}

function chooseLatestSubscription(
  current: BillingSubscriptionRow | null,
  candidate: BillingSubscriptionRow,
): BillingSubscriptionRow {
  if (!current) return candidate;
  if (candidate.updatedAt.getTime() !== current.updatedAt.getTime()) {
    return candidate.updatedAt.getTime() > current.updatedAt.getTime()
      ? candidate
      : current;
  }
  return candidate.currentPeriodEnd.getTime() >
    current.currentPeriodEnd.getTime()
    ? candidate
    : current;
}

function toBillingSubscriptionSummary(
  row: BillingSubscriptionRow,
  now: Date,
  stripePrices?: StripePrices,
): BillingSubscriptionSummary {
  const expired = ACTIVE_SUBSCRIPTION_STATUSES.has(row.status) && !isWithinPaidPeriod(row, now);
  return {
    provider: row.provider,
    plan: parseSubscriptionPlan(row.plan),
    status: expired ? "expired" : row.status,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    currentPeriodEnd: row.currentPeriodEnd.toISOString(),
    interval: billingInterval(row, stripePrices),
    lifetime: row.lifetime,
    providerProductId: row.providerProductId,
    providerStore: row.store,
  };
}

export function selectBillingSubscriptionSummary(
  rows: readonly BillingSubscriptionRow[],
  now = new Date(),
  stripePrices?: StripePrices,
): BillingSubscriptionSummary | null {
  const selected =
    selectActivePaidSubscription(rows, now) ??
    rows.reduce<BillingSubscriptionRow | null>(chooseLatestSubscription, null);
  return selected
    ? toBillingSubscriptionSummary(selected, now, stripePrices)
    : null;
}

export function selectActivePaidSubscriptionSummaries(
  rows: readonly BillingSubscriptionRow[],
  now = new Date(),
): BillingSubscriptionSummary[] {
  return rows
    .filter((row) => isActivePaidSubscription(row, now))
    .map((row) => toBillingSubscriptionSummary(row, now));
}

export function readBillingSubscriptions(
  postgres: PostgresBinding,
  userId: string,
): Promise<BillingSubscriptionRow[]> {
  return createGlobalDb(postgres, { schema: globalSchema }).query.billingSubscriptions.findMany({
    where: eq(globalSchema.billingSubscriptions.userId, userId),
    columns: { rawStatusJson: false },
  });
}

export async function saveBillingSubscriptions(
  postgres: PostgresBinding,
  snapshots: readonly BillingSubscriptionSnapshot[],
): Promise<void> {
  if (snapshots.length === 0) return;
  const store = new PostgresStore(postgres);
  const db = createGlobalDb(store, { schema: globalSchema });
  const table = globalSchema.billingSubscriptions;
  const rows = snapshots
    .map((snapshot) => ({
      snapshot,
      id: `${snapshot.provider}:${snapshot.providerSubscriptionId}`,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  await store.transaction(async () => {
    for (const { snapshot, id } of rows) {
      await store.sql.exec("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", id);
      const state = {
        userId: snapshot.userId,
        providerCustomerId: snapshot.providerCustomerId,
        providerProductId: snapshot.providerProductId,
        plan: snapshot.plan,
        status: snapshot.status,
        currentPeriodStart: snapshot.currentPeriodStart,
        currentPeriodEnd: snapshot.currentPeriodEnd,
        environment: snapshot.environment,
        store: snapshot.store ?? null,
        cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd ?? false,
        lifetime: snapshot.lifetime ?? false,
        rawStatusJson: snapshot.rawStatusJson ?? null,
        updatedAt: snapshot.observedAt,
      };
      await db
        .insert(table)
        .values({
          ...state,
          id,
          provider: snapshot.provider,
          providerSubscriptionId: snapshot.providerSubscriptionId,
          createdAt: snapshot.observedAt,
        })
        .onConflictDoUpdate({
          target: [table.provider, table.providerSubscriptionId],
          set: state,
          setWhere: lte(table.updatedAt, snapshot.observedAt),
        });
    }
  });
}
