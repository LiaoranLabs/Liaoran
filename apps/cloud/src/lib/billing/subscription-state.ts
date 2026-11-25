import {
  ACTIVE_SUBSCRIPTION_STATUSES,
  BillingPlanSchema,
  DAY_MS,
  PLAN_RANK,
  type BillingPlan,
} from "@liaoran/shared";
import type { billingSubscriptions } from "../../db/schema/global";

export type BillingSubscriptionAccess = Pick<
  typeof billingSubscriptions.$inferSelect,
  "plan" | "status" | "currentPeriodStart" | "currentPeriodEnd" | "lifetime"
>;

export function parseSubscriptionPlan(value: string): BillingPlan {
  const result = BillingPlanSchema.safeParse(value);
  return result.success ? result.data : "free";
}

function isWithinPaidPeriod(
  row: Pick<BillingSubscriptionAccess, "currentPeriodEnd" | "lifetime">,
  now: Date,
): boolean {
  return row.lifetime || row.currentPeriodEnd.getTime() > now.getTime();
}

export function isLapsedSubscription(
  row: Pick<BillingSubscriptionAccess, "status" | "currentPeriodEnd" | "lifetime">,
  now: Date,
): boolean {
  return (
    ACTIVE_SUBSCRIPTION_STATUSES.has(row.status) && !isWithinPaidPeriod(row, now)
  );
}

export function isRecentlyLapsedSubscription(
  row: BillingSubscriptionAccess,
  now: Date,
): boolean {
  return (
    isLapsedSubscription(row, now) &&
    parseSubscriptionPlan(row.plan) !== "free" &&
    now.getTime() - row.currentPeriodEnd.getTime() < DAY_MS
  );
}

export function isActivePaidSubscription(
  row: BillingSubscriptionAccess,
  now: Date,
): boolean {
  return (
    ACTIVE_SUBSCRIPTION_STATUSES.has(row.status) &&
    parseSubscriptionPlan(row.plan) !== "free" &&
    isWithinPaidPeriod(row, now)
  );
}

export function isBetterPlanSnapshot(
  candidate: { plan: BillingPlan; currentPeriodEnd: Date; lifetime: boolean },
  current: { plan: BillingPlan; currentPeriodEnd: Date; lifetime: boolean },
): boolean {
  if (candidate.plan !== current.plan) {
    return PLAN_RANK[candidate.plan] > PLAN_RANK[current.plan];
  }
  if (candidate.lifetime !== current.lifetime) return candidate.lifetime;
  return candidate.currentPeriodEnd.getTime() > current.currentPeriodEnd.getTime();
}

export function selectActivePaidSubscription<Row extends BillingSubscriptionAccess>(
  rows: readonly Row[],
  now: Date,
): Row | null {
  return rows.reduce<Row | null>((current, candidate) => {
    if (!isActivePaidSubscription(candidate, now)) return current;
    if (!current) return candidate;
    return isBetterPlanSnapshot(
      { ...candidate, plan: parseSubscriptionPlan(candidate.plan) },
      { ...current, plan: parseSubscriptionPlan(current.plan) },
    ) ? candidate : current;
  }, null);
}
