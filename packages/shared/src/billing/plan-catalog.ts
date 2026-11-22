import type { TranslationKey } from "../locales/schema";
import type { BillingInterval, BillingPlan } from "./usage";

export interface PlanCatalogEntry {
  id: BillingPlan;
  nameKey: TranslationKey;
  priceKey: TranslationKey;
  priceYearlyKey?: TranslationKey;
  billingKey: TranslationKey;
  billingYearlyKey?: TranslationKey;
  ctaKey: TranslationKey;
  inheritsKey?: TranslationKey;
  featureKeys: TranslationKey[];
}

export const PLAN_CATALOG: PlanCatalogEntry[] = [
  {
    id: "free",
    nameKey: "landing.plans.free.name",
    priceKey: "landing.plans.free.price",
    billingKey: "landing.plans.free.billing",
    ctaKey: "landing.plans.free.cta",
    featureKeys: [
      "landing.plans.aiCredits",
      "landing.plans.free.uploadSize",
      "landing.plans.free.tasksCount",
      "landing.plans.free.projectCount",
      "landing.plans.free.teamCount",
      "landing.plans.free.dailyAutoRuns",
      "landing.plans.free.webAccess",
      "landing.plans.free.liaoranAgent",
    ],
  },
  {
    id: "pro",
    nameKey: "landing.plans.pro.name",
    priceKey: "landing.plans.pro.price",
    priceYearlyKey: "landing.plans.pro.priceYearly",
    billingKey: "landing.plans.pro.billing",
    billingYearlyKey: "landing.plans.pro.billingYearly",
    ctaKey: "landing.plans.pro.cta",
    inheritsKey: "landing.plans.pro.includes",
    featureKeys: [
      "landing.plans.aiCredits",
      "landing.plans.pro.uploadSize",
      "landing.plans.pro.tasksCount",
      "landing.plans.pro.skills",
      "landing.plans.pro.mcpAccess",
      "landing.plans.pro.codeExecution",
      "landing.plans.pro.webAccess",
      "landing.plans.pro.projectCount",
      "landing.plans.pro.teamCount",
      "landing.plans.pro.dailyAutoRuns",
      "landing.plans.pro.liaoranAgent",
    ],
  },
  {
    id: "max",
    nameKey: "landing.plans.max.name",
    priceKey: "landing.plans.max.price",
    priceYearlyKey: "landing.plans.max.priceYearly",
    billingKey: "landing.plans.max.billing",
    billingYearlyKey: "landing.plans.max.billingYearly",
    ctaKey: "landing.plans.max.cta",
    inheritsKey: "landing.plans.max.includes",
    featureKeys: [
      "landing.plans.aiCredits",
      "landing.plans.max.uploadSize",
      "landing.plans.max.tasksCount",
      "landing.plans.max.skills",
      "landing.plans.max.mcpAccess",
      "landing.plans.max.codeExecution",
      "landing.plans.max.webAccess",
      "landing.plans.max.projectCount",
      "landing.plans.max.teamCount",
      "landing.plans.max.dailyAutoRuns",
      "landing.plans.max.liaoranAgent",
      "landing.plans.max.sandbox",
    ],
  },
];

export const BILLING_INTERVAL_LABEL_KEYS: Record<
  BillingInterval,
  TranslationKey
> = {
  monthly: "billing.cycleMonthly",
  yearly: "billing.cycleYearly",
};

export const PLAN_RANK = Object.fromEntries(
  PLAN_CATALOG.map((plan, index) => [plan.id, index]),
) as Record<BillingPlan, number>;

export function nextPlanEntry(plan: BillingPlan): PlanCatalogEntry | undefined {
  return PLAN_CATALOG[PLAN_RANK[plan] + 1];
}
