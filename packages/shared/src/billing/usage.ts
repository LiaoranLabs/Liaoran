import { z } from "zod";
import { WORKSPACE_MAX_BYTES } from "../files/workspace-upload.ts";
import type { TranslationKey } from "../locales/schema.ts";

export const BillingPlanSchema = z.enum(["free", "pro", "max"]);
export type BillingPlan = z.infer<typeof BillingPlanSchema>;

export const PaidBillingPlanSchema = BillingPlanSchema.exclude(["free"]);
export type PaidBillingPlan = z.infer<typeof PaidBillingPlanSchema>;

export const BillingIntervalSchema = z.enum(["monthly", "yearly"]);
export type BillingInterval = z.infer<typeof BillingIntervalSchema>;

export const BILLING_UNLIMITED_QUOTA = Number.MAX_SAFE_INTEGER;

export function isUnlimitedBillingQuota(value: number): boolean {
  return value >= BILLING_UNLIMITED_QUOTA;
}

const BillingCreditAmountSchema = z.number().finite().nonnegative();

export const CREDIT_TOPUP_MIN_USD = 5;
export const CREDIT_TOPUP_MAX_USD = 1000;
export const CREDIT_TOPUP_PRESETS_USD = [10, 25, 50, 100] as const;

export const BillingPurchasedCreditsSchema = z.object({
  granted: BillingCreditAmountSchema,
  used: BillingCreditAmountSchema,
  remaining: BillingCreditAmountSchema,
  debt: BillingCreditAmountSchema.default(0),
});
export type BillingPurchasedCredits = z.infer<
  typeof BillingPurchasedCreditsSchema
>;

export const BillingPlanQuotaSchema = z.object({
  aiCredits: BillingCreditAmountSchema,
  workspaceBytes: z.number().int().nonnegative().max(WORKSPACE_MAX_BYTES),
  maxFileBytes: z.number().int().nonnegative(),

  agentAutoRunsPerDay: z.number().int().nonnegative().nullable(),
});
export type BillingPlanQuota = z.infer<typeof BillingPlanQuotaSchema>;

export const BillingSubscriptionSummarySchema = z.object({
  provider: z.string(),
  plan: BillingPlanSchema,
  status: z.string(),
  cancelAtPeriodEnd: z.boolean(),
  currentPeriodEnd: z.string(),
  interval: BillingIntervalSchema.nullable().default(null),
  lifetime: z.boolean().default(false),
  providerProductId: z.string().nullable().default(null),
  providerStore: z.string().nullable().default(null),
  pendingChange: z
    .object({
      plan: PaidBillingPlanSchema.nullable(),
      interval: BillingIntervalSchema.nullable(),
    })
    .nullable()
    .default(null),
});
export type BillingSubscriptionSummary = z.infer<
  typeof BillingSubscriptionSummarySchema
>;

export const ACTIVE_SUBSCRIPTION_STATUSES: ReadonlySet<string> = new Set([
  "active",
  "trialing",
  "grace",
]);

export function activeBillingSubscription(
  subscription: BillingSubscriptionSummary | null | undefined,
): BillingSubscriptionSummary | null {
  return subscription &&
    subscription.plan !== "free" &&
    ACTIVE_SUBSCRIPTION_STATUSES.has(subscription.status)
    ? subscription
    : null;
}

export const BillingFeatureFlagsSchema = z.object({
  skills: z.boolean(),
  mcpAccess: z.boolean(),
  codeExecution: z.boolean(),
  webAccess: z.boolean(),
  customAgents: z.boolean(),
  sandbox: z.boolean(),
});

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
    aiPurchasedCreditsUsed: BillingCreditAmountSchema.default(0),
    aiInputTokens: z.number().int().nonnegative(),
    aiOutputTokens: z.number().int().nonnegative(),
    aiCacheReadTokens: z.number().int().nonnegative(),
    aiCost: z.number().nonnegative(),
    aiRunCount: z.number().int().nonnegative(),
    workspaceBytes: z.number().int().nonnegative(),
    workspaceSnapshotAt: z.string().nullable(),
  }),
  purchasedCredits: BillingPurchasedCreditsSchema.default({
    granted: 0,
    used: 0,
    remaining: 0,
    debt: 0,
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

export const BillingPortalRequestSchema = z.discriminatedUnion("flow", [
  z.object({ flow: z.literal("cancel") }),
  BillingCheckoutRequestSchema.extend({ flow: z.literal("update") }),
]);
export type BillingPortalRequest = z.infer<typeof BillingPortalRequestSchema>;

export const BillingCreditCheckoutRequestSchema = z.object({
  amountCents: z
    .number()
    .int()
    .min(CREDIT_TOPUP_MIN_USD * 100)
    .max(CREDIT_TOPUP_MAX_USD * 100),
  requestId: z.uuid(),
});
export type BillingCreditCheckoutRequest = z.infer<
  typeof BillingCreditCheckoutRequestSchema
>;

export const BillingRedirectResponseSchema = z.object({
  url: z.string().url(),
});
export type BillingRedirectResponse = z.infer<
  typeof BillingRedirectResponseSchema
>;

export const BillingCreditCheckoutResponseSchema =
  BillingRedirectResponseSchema.extend({
    topupId: z.uuid(),
  });
export type BillingCreditCheckoutResponse = z.infer<
  typeof BillingCreditCheckoutResponseSchema
>;

export const BillingCreditTopupStatusSchema = z.enum([
  "pending",
  "paid",
  "partially_refunded",
  "refunded",
  "disputed",
  "failed",
  "expired",
]);
export const BillingCreditTopupResponseSchema = z.object({
  topupId: z.uuid(),
  status: BillingCreditTopupStatusSchema,
  amountCents: z.number().int().positive(),
});
export type BillingCreditTopupResponse = z.infer<
  typeof BillingCreditTopupResponseSchema
>;

export function billingCreditBalance(usage: {
  quotas: Pick<BillingUsageResponse["quotas"], "aiCredits">;
  usage: Pick<
    BillingUsageResponse["usage"],
    "aiCreditsUsed" | "aiPurchasedCreditsUsed"
  >;
  purchasedCredits: BillingPurchasedCredits;
}) {
  const planRemaining = Math.max(
    0,
    usage.quotas.aiCredits -
      (usage.usage.aiCreditsUsed - usage.usage.aiPurchasedCreditsUsed),
  );
  return {
    planRemaining,
    purchasedRemaining: usage.purchasedCredits.remaining,
    debt: usage.purchasedCredits.debt,
    available:
      usage.purchasedCredits.debt > 0
        ? 0
        : planRemaining + usage.purchasedCredits.remaining,
  };
}

export function organizationPlanQuota<Quota extends { aiCredits: number }>(
  plan: BillingPlan,
  quota: Quota,
): Quota {
  return plan === "free" ? { ...quota, aiCredits: 0 } : quota;
}

export function hasIncludedCredits(usage: {
  quotas: { aiCredits: number };
}): boolean {
  return usage.quotas.aiCredits > 0;
}

function creditAlertKey(
  usage: BillingUsageResponse,
  debt: number,
): TranslationKey | null {
  if (debt > 0) return "billing.creditsDebt";
  if (!usage.overLimit.aiCredits) return null;
  return hasIncludedCredits(usage)
    ? "billing.overLimit.body"
    : "billing.overLimit.noIncludedCredits";
}

export function billingCreditMeter(usage: BillingUsageResponse) {
  const balance = billingCreditBalance(usage);
  const quota = usage.quotas.aiCredits;
  const scale = Math.max(quota + balance.purchasedRemaining, 1e-9);
  const percent = (value: number) => (Math.max(0, value) / scale) * 100;
  return {
    balance,
    segments: {
      planUsed: percent(quota - balance.planRemaining),
      planRemaining: percent(balance.planRemaining),
      purchased: percent(balance.purchasedRemaining),
    },
    showPlan: hasIncludedCredits(usage),
    showPurchased:
      usage.purchasedCredits.granted > 0 ||
      usage.purchasedCredits.remaining > 0,
    alertKey: creditAlertKey(usage, balance.debt),
  };
}

export function parseCreditTopupAmount(raw: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw.trim())) return null;
  const [dollars, cents = ""] = raw.trim().split(".");
  const amount = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
  return Number.isSafeInteger(amount) &&
    amount >= CREDIT_TOPUP_MIN_USD * 100 &&
    amount <= CREDIT_TOPUP_MAX_USD * 100
    ? amount
    : null;
}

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

export const BillingSyncResponseSchema = z.object({
  synced: z.boolean(),
});
export type BillingSyncResponse = z.infer<typeof BillingSyncResponseSchema>;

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
