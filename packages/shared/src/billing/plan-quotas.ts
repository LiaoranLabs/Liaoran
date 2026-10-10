import type { TranslationKey } from "../locales/schema.ts";
import { formatQuotaBytes, type BillingFormatters } from "./format.ts";
import type { BillingPlan } from "./usage.ts";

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
  "landing.plans.free.workspaceLimit": "workspaceBytes",
  "landing.plans.free.dailyAutoRuns": "agentAutoRunsPerDay",
  "landing.plans.pro.uploadSize": "maxFileBytes",
  "landing.plans.pro.workspaceLimit": "workspaceBytes",
  "landing.plans.pro.dailyAutoRuns": "agentAutoRunsPerDay",
  "landing.plans.max.uploadSize": "maxFileBytes",
  "landing.plans.max.workspaceLimit": "workspaceBytes",
  "landing.plans.max.dailyAutoRuns": "agentAutoRunsPerDay",
};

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
    return limits.aiCredits == null
      ? "…"
      : formatters.credits(limits.aiCredits);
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
