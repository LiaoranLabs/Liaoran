import type { TranslationKey } from "../locales/schema.ts";
import { ORGANIZATION_LIMITS } from "../organizations.ts";
import { formatQuotaBytes, type BillingFormatters } from "./format.ts";
import type { PlanCatalogEntry } from "./plan-catalog.ts";
import { organizationPlanQuota, type BillingPlan } from "./usage.ts";

export interface PublicPlanLimits {
  aiCredits: number;
  workspaceBytes: number;
  maxFileBytes: number;
  agentAutoRunsPerDay: number | null;
}

export type PlanQuotasResponse = Record<BillingPlan, PublicPlanLimits>;

const PLAN_CARD_QUOTA_FIELD: Partial<
  Record<TranslationKey, keyof PublicPlanLimits>
> = {
  "landing.plans.aiCredits": "aiCredits",
  "landing.plans.free.uploadSize": "maxFileBytes",
  "landing.plans.free.dailyAutoRuns": "agentAutoRunsPerDay",
  "landing.plans.pro.uploadSize": "maxFileBytes",
  "landing.plans.pro.dailyAutoRuns": "agentAutoRunsPerDay",
  "landing.plans.max.uploadSize": "maxFileBytes",
  "landing.plans.max.dailyAutoRuns": "agentAutoRunsPerDay",
};

const PLAN_CARD_TEAM_COUNT_KEYS = new Set<TranslationKey>([
  "landing.plans.free.teamCount",
  "landing.plans.pro.teamCount",
  "landing.plans.max.teamCount",
]);

export function organizationPlanQuotas(
  quotas: PlanQuotasResponse,
): PlanQuotasResponse {
  return { ...quotas, free: organizationPlanQuota("free", quotas.free) };
}

export function planCardFeatureKeys(
  plan: Pick<PlanCatalogEntry, "id" | "inheritsKey" | "featureKeys">,
  quotas: PlanQuotasResponse | undefined,
): TranslationKey[] {
  const keys = plan.inheritsKey
    ? [plan.inheritsKey, ...plan.featureKeys]
    : plan.featureKeys;
  return quotas?.[plan.id].aiCredits === 0
    ? keys.filter((key) => PLAN_CARD_QUOTA_FIELD[key] !== "aiCredits")
    : keys;
}

export function formatPlanQuota(
  quotas: PlanQuotasResponse | undefined,
  plan: BillingPlan,
  field: keyof PublicPlanLimits,
  formatters: BillingFormatters,
  unlimitedLabel: string,
): string {
  if (!quotas) return "…";
  const limits = quotas[plan];
  if (field === "aiCredits") {
    if (limits.aiCredits == null) return "…";
    return limits.aiCredits === 0 ? "—" : formatters.credits(limits.aiCredits);
  }
  if (field === "agentAutoRunsPerDay") {
    const cap = limits.agentAutoRunsPerDay;
    return cap == null ? unlimitedLabel : formatters.integer(cap);
  }
  if (
    field === "maxFileBytes" &&
    limits.maxFileBytes >= limits.workspaceBytes
  ) {
    return unlimitedLabel;
  }
  return formatQuotaBytes(limits[field], formatters, unlimitedLabel);
}

export function formatPlanCardFeature(
  featureKey: TranslationKey,
  translated: string,
  quotas: PlanQuotasResponse | undefined,
  plan: BillingPlan,
  formatters: BillingFormatters,
  unlimitedLabel: string,
): string {
  if (PLAN_CARD_TEAM_COUNT_KEYS.has(featureKey))
    return translated.replace(
      "{count}",
      formatters.integer(ORGANIZATION_LIMITS[plan]),
    );
  const field = PLAN_CARD_QUOTA_FIELD[featureKey];
  if (!field) return translated;
  const quota = formatPlanQuota(
    quotas,
    plan,
    field,
    formatters,
    unlimitedLabel,
  );

  return translated.replace("{size}", quota).replace("{count}", quota);
}
