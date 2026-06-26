import {
  BillingPlanSchema,
  type BackofficeEffectiveEntitlement,
  type BillingPlan,
  type BillingSubscriptionSummary,
} from "@liaoran/shared";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as control from "../../db/control/schema";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
} from "../billing/entitlements";
import { resolveBillingSubscriptionSummary } from "../billing/subscriptions";

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "grace"]);

type BillingSubscriptionRow =
  typeof control.billingSubscriptions.$inferSelect;

function parsePlan(value: string): BillingPlan {
  const result = BillingPlanSchema.safeParse(value);
  return result.success ? result.data : "free";
}

function isActivePaidSubscription(row: BillingSubscriptionRow): boolean {
  return (
    ACTIVE_SUBSCRIPTION_STATUSES.has(row.status) && parsePlan(row.plan) !== "free"
  );
}

function isActivePaidSubscriptionSummary(
  summary: BillingSubscriptionSummary | null,
): summary is BillingSubscriptionSummary {
  return (
    summary != null &&
    ACTIVE_SUBSCRIPTION_STATUSES.has(summary.status) &&
    summary.plan !== "free"
  );
}

function revenueCatProviderStore(row: BillingSubscriptionRow): string | null {
  if (row.provider !== "revenuecat" || !row.rawStatusJson) return null;
  try {
    const parsed = JSON.parse(row.rawStatusJson) as Record<string, unknown>;
    const selected =
      typeof parsed.selected === "object" && parsed.selected !== null
        ? (parsed.selected as Record<string, unknown>)
        : null;
    const subscription =
      typeof selected?.subscription === "object" &&
      selected.subscription !== null
        ? (selected.subscription as Record<string, unknown>)
        : null;
    return typeof subscription?.store === "string" ? subscription.store : null;
  } catch {
    return null;
  }
}

function cancelAtPeriodEnd(row: BillingSubscriptionRow): boolean {
  if (!row.rawStatusJson) return false;
  try {
    const parsed = JSON.parse(row.rawStatusJson) as Record<string, unknown>;
    return (
      parsed.cancel_at_period_end === true ||
      parsed.cancelAtPeriodEnd === true
    );
  } catch {
    return false;
  }
}

function toSubscriptionSummary(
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

async function readActiveSubscriptions(input: {
  controlDb: D1Database;
  userId: string;
}): Promise<BillingSubscriptionSummary[]> {
  const db = drizzle(input.controlDb, { schema: control });
  const [selected, rows] = await Promise.all([
    resolveBillingSubscriptionSummary(input),
    db.query.billingSubscriptions.findMany({
      where: eq(control.billingSubscriptions.userId, input.userId),
    }),
  ]);
  const activeRows = rows.filter(isActivePaidSubscription);
  if (activeRows.length <= 1) {
    return isActivePaidSubscriptionSummary(selected) ? [selected] : [];
  }
  return activeRows.map(toSubscriptionSummary);
}

export async function resolveBackofficeEffectiveEntitlement(input: {
  controlDb: D1Database;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  now?: Date;
}): Promise<BackofficeEffectiveEntitlement> {
  const now = input.now ?? new Date();
  const [baseline, activeSubscriptions] = await Promise.all([
    resolveUserEntitlement(input.controlDb, input.userId, now),
    readActiveSubscriptions({
      controlDb: input.controlDb,
      userId: input.userId,
    }),
  ]);

  const quotas = resolvePlanQuota(input.env, {
    plan: baseline.plan,
    quotaOverride: baseline.quotaOverride,
  });

  return {
    effectivePlan: baseline.plan,
    effectiveSource: baseline.quotaOverride
      ? "baseline_override"
      : "subscription",
    baselinePlan: baseline.plan,
    currentPeriodStart: baseline.currentPeriodStart.toISOString(),
    currentPeriodEnd: baseline.currentPeriodEnd.toISOString(),
    quotaOverride: baseline.quotaOverride,
    quotas,
    activeSubscriptions,
  };
}
