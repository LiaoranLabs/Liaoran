import { z } from "zod";

export const BillingPlanSchema = z.enum(["free", "pro", "max"]);
export type BillingPlan = z.infer<typeof BillingPlanSchema>;

export const BillingPlanQuotaSchema = z.object({
  aiCredits: z.number().int().nonnegative(),
  workspaceBytes: z.number().int().nonnegative(),
  maxFileBytes: z.number().int().nonnegative(),
});
export type BillingPlanQuota = z.infer<typeof BillingPlanQuotaSchema>;

export const BillingUsageResponseSchema = z.object({
  entitlement: z.object({
    userId: z.string(),
    plan: BillingPlanSchema,
    currentPeriodStart: z.string(),
    currentPeriodEnd: z.string(),
    quotaOverride: BillingPlanQuotaSchema.partial().nullable(),
  }),
  quotas: BillingPlanQuotaSchema,
  usage: z.object({
    aiCreditsUsed: z.number().int().nonnegative(),
    aiInputTokens: z.number().int().nonnegative(),
    aiOutputTokens: z.number().int().nonnegative(),
    aiCacheReadTokens: z.number().int().nonnegative(),
    aiCost: z.number().nonnegative(),
    aiRunCount: z.number().int().nonnegative(),
    workspaceBytes: z.number().int().nonnegative(),
    workspaceSnapshotAt: z.string().nullable(),
  }),
  overLimit: z.object({
    aiCredits: z.boolean(),
    workspaceBytes: z.boolean(),
  }),
});
export type BillingUsageResponse = z.infer<typeof BillingUsageResponseSchema>;

export const BillingLimitCodeSchema = z.enum([
  "ai_credits_exhausted",
  "workspace_file_too_large",
  "workspace_capacity_exceeded",
  "billing_config_invalid",
  "billing_entitlement_unavailable",
]);
export type BillingLimitCode = z.infer<typeof BillingLimitCodeSchema>;
