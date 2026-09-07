import {
  BillingPlanSchema,
  type BillingPlan,
  type BillingSubscriptionSummary,
} from "@liaoran/shared";
import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import type { PostgresBinding } from "../../db";
import { createGlobalDb } from "../../db";

import * as globalSchema from "../../db/schema/global";
import {
  addOneMonth,
  createDefaultFreeEntitlement,
  PLAN_RANK,
} from "./entitlements";

export type BillingProvider = "stripe" | "apple" | "revenuecat";

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "grace"]);

export interface BillingSubscriptionInput {
  postgres: PostgresBinding;
  provider: BillingProvider;
  userId: string;
  providerCustomerId: string | null;
  providerSubscriptionId: string;
  providerProductId: string | null;
  plan: BillingPlan;
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  environment: string;
  rawStatusJson?: string | null;
  preserveCurrentPeriod?: boolean;
  now: Date;
}

export type BillingSubscriptionRow =
  typeof globalSchema.billingSubscriptions.$inferSelect;

function subscriptionId(
  provider: BillingProvider,
  providerSubscriptionId: string,
) {
  return `${provider}:${providerSubscriptionId}`;
}

function parsePlan(value: string): BillingPlan {
  const result = BillingPlanSchema.safeParse(value);
  return result.success ? result.data : "free";
}

function isActivePaidSubscription(row: BillingSubscriptionRow): boolean {
  return (
    ACTIVE_SUBSCRIPTION_STATUSES.has(row.status) &&
    parsePlan(row.plan) !== "free"
  );
}

export function isBetterPlanSnapshot(
  candidate: { plan: BillingPlan; currentPeriodEnd: Date },
  current: { plan: BillingPlan; currentPeriodEnd: Date },
): boolean {
  if (PLAN_RANK[candidate.plan] !== PLAN_RANK[current.plan]) {
    return PLAN_RANK[candidate.plan] > PLAN_RANK[current.plan];
  }
  return (
    candidate.currentPeriodEnd.getTime() > current.currentPeriodEnd.getTime()
  );
}

function chooseBetterSubscription(
  current: BillingSubscriptionRow | null,
  candidate: BillingSubscriptionRow,
): BillingSubscriptionRow {
  if (!current) return candidate;
  return isBetterPlanSnapshot(
    {
      plan: parsePlan(candidate.plan),
      currentPeriodEnd: candidate.currentPeriodEnd,
    },
    {
      plan: parsePlan(current.plan),
      currentPeriodEnd: current.currentPeriodEnd,
    },
  )
    ? candidate
    : current;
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

function cancelAtPeriodEnd(row: BillingSubscriptionRow): boolean {
  if (!row.rawStatusJson) return false;
  try {
    const parsed = JSON.parse(row.rawStatusJson) as Record<string, unknown>;
    const nestedSubscription =
      typeof parsed.subscription === "object" && parsed.subscription !== null
        ? (parsed.subscription as Record<string, unknown>)
        : null;
    const cancelAt =
      typeof parsed.cancel_at === "number"
        ? parsed.cancel_at
        : typeof parsed.cancelAt === "number"
          ? parsed.cancelAt
          : typeof nestedSubscription?.cancel_at === "number"
            ? nestedSubscription.cancel_at
            : typeof nestedSubscription?.cancelAt === "number"
              ? nestedSubscription.cancelAt
              : null;
    const endedAt =
      parsed.ended_at ??
      parsed.endedAt ??
      nestedSubscription?.ended_at ??
      nestedSubscription?.endedAt;
    return (
      parsed.cancel_at_period_end === true ||
      parsed.cancelAtPeriodEnd === true ||
      nestedSubscription?.cancel_at_period_end === true ||
      nestedSubscription?.cancelAtPeriodEnd === true ||
      (typeof cancelAt === "number" &&
        Number.isFinite(cancelAt) &&
        cancelAt > 0 &&
        endedAt == null)
    );
  } catch {
    return false;
  }
}

function revenueCatProviderStore(row: BillingSubscriptionRow): string | null {
  if (row.provider !== "revenuecat" || !row.rawStatusJson) return null;
  try {
    const parsed = JSON.parse(row.rawStatusJson) as Record<string, unknown>;
    const selected =
      typeof parsed.selected === "object" && parsed.selected !== null
        ? (parsed.selected as Record<string, unknown>)
        : null;
    const selectedSubscription =
      typeof selected?.subscription === "object" &&
      selected.subscription !== null
        ? (selected.subscription as Record<string, unknown>)
        : null;
    if (typeof selectedSubscription?.store === "string") {
      return selectedSubscription.store;
    }

    const customerInfo =
      typeof parsed.customer_info === "object" && parsed.customer_info !== null
        ? (parsed.customer_info as Record<string, unknown>)
        : null;
    const subscriber =
      typeof customerInfo?.subscriber === "object" &&
      customerInfo.subscriber !== null
        ? (customerInfo.subscriber as Record<string, unknown>)
        : null;
    const subscriptions =
      typeof subscriber?.subscriptions === "object" &&
      subscriber.subscriptions !== null
        ? (subscriber.subscriptions as Record<string, unknown>)
        : null;
    const productSubscription =
      row.providerProductId &&
      typeof subscriptions?.[row.providerProductId] === "object" &&
      subscriptions[row.providerProductId] !== null
        ? (subscriptions[row.providerProductId] as Record<string, unknown>)
        : null;
    return typeof productSubscription?.store === "string"
      ? productSubscription.store
      : null;
  } catch {
    return null;
  }
}

function toBillingSubscriptionSummary(
  row: BillingSubscriptionRow,
): BillingSubscriptionSummary {
  return {
    provider: row.provider,
    plan: parsePlan(row.plan),
    status: row.status,
    cancelAtPeriodEnd: cancelAtPeriodEnd(row),
    currentPeriodEnd: row.currentPeriodEnd.toISOString(),
    providerProductId: row.providerProductId,
    providerStore: revenueCatProviderStore(row),
  };
}

export function stripeBillingEnvironment(secretKey: string): "live" | "test" {
  return secretKey.startsWith("sk_live_") ? "live" : "test";
}

export async function findBillingProviderCustomerId(input: {
  postgres: PostgresBinding;
  userId: string;
  provider: BillingProvider;
}): Promise<string | null> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const row = await db.query.billingSubscriptions.findFirst({
    where: and(
      eq(globalSchema.billingSubscriptions.userId, input.userId),
      eq(globalSchema.billingSubscriptions.provider, input.provider),
      isNotNull(globalSchema.billingSubscriptions.providerCustomerId),
    ),
    orderBy: [desc(globalSchema.billingSubscriptions.updatedAt)],
  });
  return row?.providerCustomerId ?? null;
}

export async function findBillingSubscriptionUserId(input: {
  postgres: PostgresBinding;
  provider: BillingProvider;
  providerSubscriptionId: string;
  providerCustomerId: string | null;
}): Promise<string | null> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const row = await db.query.billingSubscriptions.findFirst({
    where: and(
      eq(globalSchema.billingSubscriptions.provider, input.provider),
      input.providerCustomerId
        ? or(
            eq(
              globalSchema.billingSubscriptions.providerSubscriptionId,
              input.providerSubscriptionId,
            ),
            eq(
              globalSchema.billingSubscriptions.providerCustomerId,
              input.providerCustomerId,
            ),
          )
        : eq(
            globalSchema.billingSubscriptions.providerSubscriptionId,
            input.providerSubscriptionId,
          ),
    ),
  });
  return row?.userId ?? null;
}

export function selectBillingSubscriptionSummary(
  rows: BillingSubscriptionRow[],
): BillingSubscriptionSummary | null {
  const selectedActive = rows
    .filter(isActivePaidSubscription)
    .reduce<BillingSubscriptionRow | null>(chooseBetterSubscription, null);
  const selected =
    selectedActive ??
    rows.reduce<BillingSubscriptionRow | null>(chooseLatestSubscription, null);
  return selected ? toBillingSubscriptionSummary(selected) : null;
}

export function selectActivePaidSubscriptionSummaries(
  rows: BillingSubscriptionRow[],
): BillingSubscriptionSummary[] {
  return rows
    .filter(isActivePaidSubscription)
    .map(toBillingSubscriptionSummary);
}

export async function resolveBillingSubscriptionSummary(input: {
  postgres: PostgresBinding;
  userId: string;
}): Promise<BillingSubscriptionSummary | null> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const rows = await db.query.billingSubscriptions.findMany({
    where: eq(globalSchema.billingSubscriptions.userId, input.userId),
  });
  return selectBillingSubscriptionSummary(rows);
}

export async function hasProcessedBillingProviderEvent(input: {
  postgres: PostgresBinding;
  provider: BillingProvider;
  eventId: string;
}): Promise<boolean> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const row = await db.query.billingProviderEvents.findFirst({
    where: and(
      eq(globalSchema.billingProviderEvents.provider, input.provider),
      eq(globalSchema.billingProviderEvents.eventId, input.eventId),
    ),
  });
  return Boolean(row);
}

export async function markBillingProviderEventProcessed(input: {
  postgres: PostgresBinding;
  provider: BillingProvider;
  eventId: string;
  eventType: string;
  now: Date;
}): Promise<void> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  await db
    .insert(globalSchema.billingProviderEvents)
    .values({
      provider: input.provider,
      eventId: input.eventId,
      eventType: input.eventType,
      processedAt: input.now,
      createdAt: input.now,
    })
    .onConflictDoNothing();
}

export async function upsertBillingSubscription(
  input: BillingSubscriptionInput,
): Promise<void> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const existing = input.preserveCurrentPeriod
    ? await db.query.billingSubscriptions.findFirst({
        where: and(
          eq(globalSchema.billingSubscriptions.provider, input.provider),
          eq(
            globalSchema.billingSubscriptions.providerSubscriptionId,
            input.providerSubscriptionId,
          ),
        ),
      })
    : null;
  const values = {
    id: subscriptionId(input.provider, input.providerSubscriptionId),
    userId: input.userId,
    provider: input.provider,
    providerCustomerId: input.providerCustomerId,
    providerSubscriptionId: input.providerSubscriptionId,
    providerProductId: input.providerProductId,
    plan: input.plan,
    status: input.status,
    currentPeriodStart:
      existing?.currentPeriodStart ?? input.currentPeriodStart,
    currentPeriodEnd: existing?.currentPeriodEnd ?? input.currentPeriodEnd,
    environment: input.environment,
    rawStatusJson: input.rawStatusJson ?? null,
    createdAt: input.now,
    updatedAt: input.now,
  };

  await db
    .insert(globalSchema.billingSubscriptions)
    .values(values)
    .onConflictDoUpdate({
      target: [
        globalSchema.billingSubscriptions.provider,
        globalSchema.billingSubscriptions.providerSubscriptionId,
      ],
      set: {
        userId: values.userId,
        providerCustomerId: values.providerCustomerId,
        providerProductId: values.providerProductId,
        plan: values.plan,
        status: values.status,
        currentPeriodStart: values.currentPeriodStart,
        currentPeriodEnd: values.currentPeriodEnd,
        environment: values.environment,
        rawStatusJson: values.rawStatusJson,
        updatedAt: values.updatedAt,
      },
    });
}

export async function recomputeUserEntitlementFromBillingSubscriptions(input: {
  postgres: PostgresBinding;
  userId: string;
  now: Date;
}): Promise<void> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  await createDefaultFreeEntitlement(input.postgres, input.userId, input.now);
  const existingEntitlement = await db.query.userEntitlements.findFirst({
    where: eq(globalSchema.userEntitlements.userId, input.userId),
  });
  const rows = await db.query.billingSubscriptions.findMany({
    where: eq(globalSchema.billingSubscriptions.userId, input.userId),
  });
  const selected = rows
    .filter(isActivePaidSubscription)
    .reduce<BillingSubscriptionRow | null>(chooseBetterSubscription, null);
  const currentPeriodStart =
    selected?.currentPeriodStart ??
    existingEntitlement?.currentPeriodStart ??
    input.now;
  const currentPeriodEnd =
    selected?.currentPeriodEnd ??
    existingEntitlement?.currentPeriodEnd ??
    addOneMonth(currentPeriodStart);

  await db
    .update(globalSchema.userEntitlements)
    .set({
      plan: selected ? parsePlan(selected.plan) : "free",
      currentPeriodStart,
      currentPeriodEnd,
      updatedAt: input.now,
    })
    .where(eq(globalSchema.userEntitlements.userId, input.userId));
}
