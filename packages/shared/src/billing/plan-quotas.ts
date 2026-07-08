import type { TranslationKey } from "../locales/schema.ts";
import { formatQuotaBytes, type BillingFormatters } from "./format.ts";
import type { BillingPlan } from "./usage.ts";

export interface PlanUploadLimits {
  workspaceBytes: number;
  maxFileBytes: number;
}

/** Shape of GET /billing/plans — the per-plan storage/upload limits. */
export type PlanQuotasResponse = Record<BillingPlan, PlanUploadLimits>;

// Plan-card feature rows whose "{size}" placeholder is filled from the
// live quota config instead of a hardcoded translation. Shared so the web
// and mobile plan cards interpolate the same fields off the same keys.
export const PLAN_CARD_SIZE_FIELD: Partial<
  Record<TranslationKey, keyof PlanUploadLimits>
> = {
  "landing.plans.free.uploadSize": "maxFileBytes",
  "landing.plans.free.workspaceLimit": "workspaceBytes",
  "landing.plans.pro.uploadSize": "maxFileBytes",
  "landing.plans.pro.workspaceLimit": "workspaceBytes",
  "landing.plans.max.uploadSize": "maxFileBytes",
  "landing.plans.max.workspaceLimit": "workspaceBytes",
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
  field: keyof PlanUploadLimits,
  formatters: BillingFormatters,
  unlimitedLabel: string,
): string {
  if (!quotas) return "…";
  const limits = quotas[plan];
  if (field === "maxFileBytes" && limits.maxFileBytes >= limits.workspaceBytes) {
    return unlimitedLabel;
  }
  return formatQuotaBytes(limits[field], formatters, unlimitedLabel);
}
