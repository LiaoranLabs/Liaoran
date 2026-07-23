import { z } from "zod";

export const BillingPlanSchema = z.enum(["free", "pro", "max"]);
export type BillingPlan = z.infer<typeof BillingPlanSchema>;

// The paid plans are "every plan except free" — derive it so adding a plan
// to BillingPlanSchema can't leave this list out of sync.
export const PaidBillingPlanSchema = BillingPlanSchema.exclude(["free"]);
export type PaidBillingPlan = z.infer<typeof PaidBillingPlanSchema>;

export const BillingIntervalSchema = z.enum(["monthly", "yearly"]);
export type BillingInterval = z.infer<typeof BillingIntervalSchema>;

export const BILLING_UNLIMITED_QUOTA = Number.MAX_SAFE_INTEGER;

export function isUnlimitedBillingQuota(value: number): boolean {
  return value >= BILLING_UNLIMITED_QUOTA;
}

const BillingCreditAmountSchema = z.number().finite().nonnegative();

export const BillingPlanQuotaSchema = z.object({
  aiCredits: BillingCreditAmountSchema,
  workspaceBytes: z.number().int().nonnegative(),
  maxFileBytes: z.number().int().nonnegative(),
  /** Daily cap on runs agents start without a human in the loop
   * (scheduled runs, task-created automations). null = unlimited. */
  agentAutoRunsPerDay: z.number().int().nonnegative().nullable(),
});
export type BillingPlanQuota = z.infer<typeof BillingPlanQuotaSchema>;

export const BillingSubscriptionSummarySchema = z.object({
  provider: z.string(),
  plan: BillingPlanSchema,
  status: z.string(),
  cancelAtPeriodEnd: z.boolean(),
  currentPeriodEnd: z.string(),
  providerProductId: z.string().nullable().default(null),
  providerStore: z.string().nullable().default(null),
});
export type BillingSubscriptionSummary = z.infer<
  typeof BillingSubscriptionSummarySchema
>;

// Which plan-gated features the caller's current plan includes. Mirrors
// the server's BillingPlanFeatures booleans so the UI can gate entry
// points (e.g. "add agent") up front instead of only reacting to a 402.
export const BillingFeatureFlagsSchema = z.object({
  skills: z.boolean(),
  mcpAccess: z.boolean(),
  codeExecution: z.boolean(),
  webAccess: z.boolean(),
  customAgents: z.boolean(),
  sandbox: z.boolean(),
});
export type BillingFeatureFlags = z.infer<typeof BillingFeatureFlagsSchema>;

export const BillingUsageResponseSchema = z.object({
  entitlement: z.object({
    userId: z.string(),
    plan: BillingPlanSchema,
    currentPeriodStart: z.string(),
    currentPeriodEnd: z.string(),
    quotaOverride: BillingPlanQuotaSchema.partial().nullable(),
  }),
  billing: z.object({
    checkoutAvailable: z.boolean(),
    portalAvailable: z.boolean(),
    subscription: BillingSubscriptionSummarySchema.nullable().default(null),
  }),
  quotas: BillingPlanQuotaSchema,
  features: BillingFeatureFlagsSchema,
  usage: z.object({
    aiCreditsUsed: BillingCreditAmountSchema,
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

export const BillingCheckoutRequestSchema = z.object({
  plan: PaidBillingPlanSchema,
  interval: BillingIntervalSchema.default("monthly"),
});
export type BillingCheckoutRequest = z.infer<
  typeof BillingCheckoutRequestSchema
>;

export const BillingRedirectResponseSchema = z.object({
  url: z.string().url(),
});
export type BillingRedirectResponse = z.infer<
  typeof BillingRedirectResponseSchema
>;

export const RevenueCatBillingConfigResponseSchema = z.object({
  available: z.boolean(),
  appUserId: z.string(),
  platformApiKeys: z.object({
    ios: z.string().nullable(),
    android: z.string().nullable(),
  }),
});
export type RevenueCatBillingConfigResponse = z.infer<
  typeof RevenueCatBillingConfigResponseSchema
>;

export const RevenueCatBillingSyncResponseSchema = z.object({
  synced: z.boolean(),
});
export type RevenueCatBillingSyncResponse = z.infer<
  typeof RevenueCatBillingSyncResponseSchema
>;

export const BillingLimitCodeSchema = z.enum([
  "ai_credits_exhausted",
  "feature_not_in_plan",
  "task_count_exceeded",
  "project_count_exceeded",
  "workspace_file_too_large",
  "workspace_capacity_exceeded",
  "billing_config_invalid",
  "billing_entitlement_unavailable",
]);
export type BillingLimitCode = z.infer<typeof BillingLimitCodeSchema>;
