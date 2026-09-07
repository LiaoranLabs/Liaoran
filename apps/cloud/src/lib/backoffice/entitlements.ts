import {
  type BackofficeEffectiveEntitlement,
  type BillingPlan,
  type BillingSubscriptionSummary,
} from "@liaoran/shared";
import { eq } from "drizzle-orm";
import type { PostgresBinding } from "../../db";
import { createGlobalDb } from "../../db";

import * as globalSchema from "../../db/schema/global";
import {
  PLAN_RANK,
  resolvePlanQuota,
  resolveUserEntitlement,
} from "../billing/entitlements";
import { selectActivePaidSubscriptionSummaries } from "../billing/subscriptions";

async function readActiveSubscriptions(input: {
  postgres: PostgresBinding;
  userId: string;
}): Promise<BillingSubscriptionSummary[]> {
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const rows = await db.query.billingSubscriptions.findMany({
    where: eq(globalSchema.billingSubscriptions.userId, input.userId),
  });
  return selectActivePaidSubscriptionSummaries(rows);
}

export async function resolveBackofficeEffectiveEntitlement(input: {
  postgres: PostgresBinding;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  now?: Date;
  activeSubscriptions?: BillingSubscriptionSummary[];
}): Promise<BackofficeEffectiveEntitlement> {
  const now = input.now ?? new Date();
  const [baseline, activeSubscriptions] = await Promise.all([
    resolveUserEntitlement(input.postgres, input.userId, now),
    input.activeSubscriptions !== undefined
      ? Promise.resolve(input.activeSubscriptions)
      : readActiveSubscriptions({
          postgres: input.postgres,
          userId: input.userId,
        }),
  ]);

  const quotas = resolvePlanQuota(input.env, {
    plan: baseline.plan,
    quotaOverride: baseline.quotaOverride,
  });
  const source: BackofficeEffectiveEntitlement["effectiveSource"] =
    baseline.quotaOverride ||
    planOverrideIsEffective(baseline.planOverride, activeSubscriptions)
      ? "baseline_override"
      : "subscription";

  return {
    effectivePlan: baseline.plan,
    effectiveSource: source,
    baselinePlan: baseline.plan,
    planOverride: baseline.planOverride,
    currentPeriodStart: baseline.currentPeriodStart.toISOString(),
    currentPeriodEnd: baseline.currentPeriodEnd.toISOString(),
    quotaOverride: baseline.quotaOverride,
    quotas,
    activeSubscriptions,
  };
}

function planOverrideIsEffective(
  planOverride: BillingPlan | null,
  activeSubscriptions: BillingSubscriptionSummary[],
): boolean {
  if (!planOverride) return false;
  return activeSubscriptions.every(
    (subscription) => PLAN_RANK[subscription.plan] < PLAN_RANK[planOverride],
  );
}
