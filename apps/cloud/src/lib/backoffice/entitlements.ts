import {
  PLAN_RANK,
  type BackofficeEffectiveEntitlement,
  type BillingPlan,
  type BillingSubscriptionSummary,
} from "@liaoran/shared";
import type { PostgresBinding } from "../../db";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
} from "../billing/entitlements";
import {
  type BillingSubscriptionRow,
  readBillingSubscriptions,
  selectActivePaidSubscriptionSummaries,
} from "../billing/subscriptions";

export async function resolveBackofficeEffectiveEntitlement(input: {
  postgres: PostgresBinding;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  now?: Date;
  subscriptions?: readonly BillingSubscriptionRow[];
}): Promise<BackofficeEffectiveEntitlement> {
  const now = input.now ?? new Date();
  const subscriptions = input.subscriptions ?? await readBillingSubscriptions(input.postgres, input.userId);
  const baseline = await resolveUserEntitlement(input.postgres, input.userId, now, {
    subscriptions,
  });
  const activeSubscriptions = selectActivePaidSubscriptionSummaries(subscriptions, now);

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
