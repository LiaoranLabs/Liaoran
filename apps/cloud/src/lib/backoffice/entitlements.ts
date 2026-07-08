import {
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
import { selectActivePaidSubscriptionSummaries } from "../billing/subscriptions";

async function readActiveSubscriptions(input: {
  controlDb: D1Database;
  userId: string;
}): Promise<BillingSubscriptionSummary[]> {
  const db = drizzle(input.controlDb, { schema: control });
  const rows = await db.query.billingSubscriptions.findMany({
    where: eq(control.billingSubscriptions.userId, input.userId),
  });
  return selectActivePaidSubscriptionSummaries(rows);
}

export async function resolveBackofficeEffectiveEntitlement(input: {
  controlDb: D1Database;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  now?: Date;
  activeSubscriptions?: BillingSubscriptionSummary[];
}): Promise<BackofficeEffectiveEntitlement> {
  const now = input.now ?? new Date();
  const [baseline, activeSubscriptions] = await Promise.all([
    resolveUserEntitlement(input.controlDb, input.userId, now),
    input.activeSubscriptions !== undefined
      ? Promise.resolve(input.activeSubscriptions)
      : readActiveSubscriptions({
          controlDb: input.controlDb,
          userId: input.userId,
        }),
  ]);

  const quotas = resolvePlanQuota(input.env, {
    plan: baseline.plan,
    quotaOverride: baseline.quotaOverride,
  });
  const source: BackofficeEffectiveEntitlement["effectiveSource"] =
    isBaselineOverrideSource({
      plan: baseline.plan,
      quotaOverride: baseline.quotaOverride,
      activeSubscriptions,
    })
      ? "baseline_override"
      : "subscription";

  return {
    effectivePlan: baseline.plan,
    effectiveSource: source,
    baselinePlan: baseline.plan,
    currentPeriodStart: baseline.currentPeriodStart.toISOString(),
    currentPeriodEnd: baseline.currentPeriodEnd.toISOString(),
    quotaOverride: baseline.quotaOverride,
    quotas,
    activeSubscriptions,
  };
}

function isBaselineOverrideSource(input: {
  plan: BillingPlan;
  quotaOverride: unknown;
  activeSubscriptions: BillingSubscriptionSummary[];
}): boolean {
  if (input.quotaOverride) return true;
  const hasMatchingActiveSubscription = input.activeSubscriptions.some(
    (subscription) => subscription.plan === input.plan,
  );
  if (hasMatchingActiveSubscription) return false;
  return input.plan !== "free" || input.activeSubscriptions.length > 0;
}
