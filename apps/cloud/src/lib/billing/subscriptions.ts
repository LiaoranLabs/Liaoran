import {
  type BillingInterval,
  type BillingPlan,
  type BillingSubscriptionSummary,
  type PaidBillingPlan,
} from "@liaoran/shared";
import { eq, lte, sql } from "drizzle-orm";
import type { PostgresBinding } from "../../db";
import { createGlobalDb } from "../../db";
import { PostgresStore } from "../../db/postgres";

import * as globalSchema from "../../db/schema/global";
import { errorMessage, log } from "../log";
import {
  stripePriceForLookupKey,
  type StripeBillingConfig,
} from "./stripe-config";
import {
  isActivePaidSubscription,
  isLapsedSubscription,
  parseSubscriptionPlan,
  selectActivePaidSubscription,
} from "./subscription-state";

export type BillingSubscriptionPayment = Omit<
  typeof globalSchema.billingSubscriptionPayments.$inferSelect,
  "provider" | "userId" | "createdAt"
>;

export interface BillingAccountPayments {
  provider: BillingSubscriptionSnapshot["provider"];
  userId: string;
  observedAt: Date;
  payments?: readonly BillingSubscriptionPayment[];
  reportedPayments?: readonly BillingSubscriptionPayment[];
}

export interface BillingSubscriptionSnapshot {
  provider: "stripe" | "revenuecat";
  userId: string;
  providerCustomerId: string | null;
  providerSubscriptionId: string;
  providerProductId: string | null;
  pendingProductId?: string | null;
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
export type ProductPlan = { plan: PaidBillingPlan; interval: BillingInterval };
type StoreProducts = ReadonlyMap<string, ProductPlan> | null;

function stripePrice(
  row: BillingSubscriptionRow,
  productId: string | null,
  stripePrices?: StripePrices,
): ProductPlan | null {
  if (row.provider !== "stripe" || !stripePrices) return null;
  return stripePriceForLookupKey(stripePrices, productId);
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

function pendingChange(
  row: BillingSubscriptionRow,
  stripePrices?: StripePrices,
  storeProducts?: StoreProducts,
): BillingSubscriptionSummary["pendingChange"] {
  if (!row.pendingProductId) return null;
  const next =
    stripePrice(row, row.pendingProductId, stripePrices) ??
    storeProducts?.get(row.pendingProductId);
  return { plan: next?.plan ?? null, interval: next?.interval ?? null };
}

function toBillingSubscriptionSummary(
  row: BillingSubscriptionRow,
  now: Date,
  stripePrices?: StripePrices,
  storeProducts?: StoreProducts,
): BillingSubscriptionSummary {
  const expired = isLapsedSubscription(row, now);
  return {
    provider: row.provider,
    plan: parseSubscriptionPlan(row.plan),
    status: expired ? "expired" : row.status,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    currentPeriodEnd: row.currentPeriodEnd.toISOString(),
    interval:
      stripePrice(row, row.providerProductId, stripePrices)?.interval ?? null,
    lifetime: row.lifetime,
    providerProductId: row.providerProductId,
    providerStore: row.store,
    pendingChange: pendingChange(row, stripePrices, storeProducts),
  };
}

export function selectBillingSubscriptionSummary(
  rows: readonly BillingSubscriptionRow[],
  now = new Date(),
  stripePrices?: StripePrices,
  storeProducts?: StoreProducts,
): BillingSubscriptionSummary | null {
  const selected =
    selectActivePaidSubscription(rows, now) ??
    rows.reduce<BillingSubscriptionRow | null>(chooseLatestSubscription, null);
  return selected
    ? toBillingSubscriptionSummary(selected, now, stripePrices, storeProducts)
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
  accounts: readonly BillingAccountPayments[] = [],
): Promise<void> {
  const store = new PostgresStore(postgres);
  if (snapshots.length > 0) await saveSubscriptionRows(store, snapshots);
  await saveSubscriptionPayments(store, accounts).catch((error) =>
    log.warn("billing", "subscription payments were not recorded", {
      error: errorMessage(error),
    }),
  );
}

async function saveSubscriptionRows(
  store: PostgresStore,
  snapshots: readonly BillingSubscriptionSnapshot[],
): Promise<void> {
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
        pendingProductId:
          snapshot.pendingProductId === snapshot.providerProductId
            ? null
            : (snapshot.pendingProductId ?? null),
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

type PaymentList = "payments" | "reportedPayments";
type PaymentColumn = keyof BillingSubscriptionPayment;

function paymentRows(
  accounts: readonly BillingAccountPayments[],
  list: PaymentList,
) {
  const rows = accounts.flatMap((account) =>
    (account[list] ?? []).map((payment) => ({
      ...payment,
      provider: account.provider,
      userId: account.userId,
      createdAt: account.observedAt,
    })),
  );
  return [
    ...new Map(
      rows.map((row) => [`${row.provider}:${row.providerTransactionId}`, row]),
    ).values(),
  ];
}

async function saveSubscriptionPayments(
  store: PostgresStore,
  accounts: readonly BillingAccountPayments[],
): Promise<void> {
  const seen = paymentRows(accounts, "payments");
  const reported = paymentRows(accounts, "reportedPayments");
  if (seen.length + reported.length === 0) return;
  const table = globalSchema.billingSubscriptionPayments;
  const db = createGlobalDb(store);
  const upsert = async (
    rows: typeof seen,
    columns: readonly PaymentColumn[],
  ) => {
    if (rows.length === 0) return;
    const excluded = columns.map((column) =>
      sql.raw(`excluded."${table[column].name}"`),
    );
    await db
      .insert(table)
      .values(rows)
      .onConflictDoUpdate({
        target: [table.provider, table.providerTransactionId],
        set: Object.fromEntries(
          columns.map((column, index) => [column, excluded[index]]),
        ),
        setWhere: sql`(${sql.join(columns.map((column) => table[column]), sql`, `)}) IS DISTINCT FROM (${sql.join(excluded, sql`, `)})`,
      });
  };
  await store.transaction(async () => {
    await upsert(seen, ["periodEnd", "refundedAt"]);
    await upsert(reported, [
      "providerProductId",
      "periodStart",
      "periodEnd",
      "amount",
      "currency",
    ]);
  });
}
