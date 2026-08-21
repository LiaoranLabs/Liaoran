import type { TranslationKey } from "../locales/schema.ts";
import { formatQuotaBytes, type BillingFormatters } from "./format.ts";
import type { BillingPlan } from "./usage.ts";

/** Public per-plan limits: storage/upload plus the daily cap on runs
 * agents start without a human in the loop. null = unlimited. */
export interface PublicPlanLimits {
  workspaceBytes: number;
  maxFileBytes: number;
  agentAutoRunsPerDay: number | null;
}

/** Shape of GET /billing/plans — the public per-plan limits. */
export type PlanQuotasResponse = Record<BillingPlan, PublicPlanLimits>;

// Plan-card feature rows whose "{size}"/"{count}" placeholder is filled
// from the live quota config instead of a hardcoded translation.
const PLAN_CARD_QUOTA_FIELD: Partial<
  Record<TranslationKey, keyof PublicPlanLimits>
> = {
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

/**
 * One plan-card quota cell: the formatted limit, or a placeholder while
 * the /billing/plans config is still loading. A per-file cap that meets or
 * exceeds the whole workspace is no real cap (storage is the binding
 * limit), so it renders as unlimited.
 */
export function formatPlanQuota(
  quotas: PlanQuotasResponse | undefined,
  plan: BillingPlan,
  field: keyof PublicPlanLimits,
  formatters: BillingFormatters,
  unlimitedLabel: string,
): string {
  if (!quotas) return "…";
  const limits = quotas[plan];
  if (field === "agentAutoRunsPerDay") {
    const cap = limits.agentAutoRunsPerDay;
    return cap == null ? unlimitedLabel : formatters.integer(cap);
  }
  if (field === "maxFileBytes" && limits.maxFileBytes >= limits.workspaceBytes) {
    return unlimitedLabel;
  }
  return formatQuotaBytes(limits[field], formatters, unlimitedLabel);
}

/**
 * One plan-card feature row: config-backed rows get their placeholder
 * filled from the live quota, static rows pass through untouched. Owns
 * the key→field map and the placeholder vocabulary so the web and
 * mobile cards cannot drift.
 */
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
  const quota = formatPlanQuota(quotas, plan, field, formatters, unlimitedLabel);
  // Byte rows use "{size}", count rows "{count}"; each key has one.
  return translated.replace("{size}", quota).replace("{count}", quota);
}
