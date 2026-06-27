import {
  type BackofficeEffectiveEntitlement,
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
