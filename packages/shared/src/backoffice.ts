import { z } from "zod";
import {
  BillingPlanQuotaSchema,
  BillingPlanSchema,
  BillingSubscriptionSummarySchema,
} from "./billing/usage.ts";
import { SchedulerStateSchema } from "./scheduling.ts";
import { AccountDeletionInputSchema } from "./privacy.ts";

export const BackofficeEntitlementSourceSchema = z.enum([
  "subscription",
  "baseline_override",
]);
export type BackofficeEntitlementSource = z.infer<
  typeof BackofficeEntitlementSourceSchema
>;

export const BackofficeUserSortBySchema = z.enum(["createdAt", "updatedAt"]);
export type BackofficeUserSortBy = z.infer<typeof BackofficeUserSortBySchema>;
const BackofficeUserSortByQuerySchema = z.preprocess(
  (value) => (value === "all" || value === "" ? undefined : value),
  BackofficeUserSortBySchema.optional(),
);

export const BackofficeAccountKindSchema = z.enum(["person", "organization"]);
export type BackofficeAccountKind = z.infer<typeof BackofficeAccountKindSchema>;

export const BackofficeAccountStatusSchema = z.enum([
  "active",
  "pending",
  "deleting",
  "deleted",
]);
export type BackofficeAccountStatus = z.infer<
  typeof BackofficeAccountStatusSchema
>;

export const BackofficeProviderFilterSchema = z.enum([
  "stripe",
  "revenuecat",
  "none",
]);
export type BackofficeProviderFilter = z.infer<
  typeof BackofficeProviderFilterSchema
>;

export const BackofficeUsageFilterSchema = z.enum(["used", "unused"]);
export type BackofficeUsageFilter = z.infer<typeof BackofficeUsageFilterSchema>;

export const BackofficeUserListQuerySchema = z
  .object({
    search: z.string().trim().optional(),
    plan: BillingPlanSchema.optional(),
    provider: BackofficeProviderFilterSchema.optional(),
    kind: BackofficeAccountKindSchema.optional(),
    status: BackofficeAccountStatusSchema.optional(),
    source: BackofficeEntitlementSourceSchema.optional(),
    usage: BackofficeUsageFilterSchema.optional(),
    sortBy: BackofficeUserSortByQuerySchema,
    createdFrom: z.string().datetime().optional(),
    createdTo: z.string().datetime().optional(),
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type BackofficeUserListQuery = z.infer<
  typeof BackofficeUserListQuerySchema
>;

export const BackofficeAccountDeletionSchema = z.object({
  requestedAt: z.iso.datetime(),
  purgeAfter: z.iso.datetime(),
  processingAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
});
export type BackofficeAccountDeletion = z.infer<
  typeof BackofficeAccountDeletionSchema
>;

export function accountDeletionStatus(
  deletion: BackofficeAccountDeletion | null,
): BackofficeAccountStatus {
  if (!deletion) return "active";
  if (deletion.completedAt) return "deleted";
  return deletion.processingAt ? "deleting" : "pending";
}

export const BackofficeDeleteAccountRequestSchema =
  AccountDeletionInputSchema.pick({
    confirmation: true,
  }).strict();

export const BackofficeDeleteAccountResponseSchema = z.object({
  accepted: z.literal(true),
});

export const BackofficeUserSummarySchema = z
  .object({
    id: z.string(),
    kind: BackofficeAccountKindSchema.default("person"),
    ownerUserId: z.string().nullable().default(null),
    ownerEmail: z.string().nullable().default(null),
    email: z.string().nullable(),
    name: z.string(),
    image: z.string().nullable(),

    doId: z.string().nullable().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
    deletion: BackofficeAccountDeletionSchema.nullable().default(null),
  })
  .strict();

export const BackofficeUsageSchema = z.object({
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  aiCreditsUsed: z.number().finite().nonnegative(),
  aiPurchasedCreditsUsed: z.number().finite().nonnegative().default(0),
  aiInputTokens: z.number().int().nonnegative(),
  aiOutputTokens: z.number().int().nonnegative(),
  aiCacheReadTokens: z.number().int().nonnegative(),
  aiCost: z.number().nonnegative(),
  aiRunCount: z.number().int().nonnegative(),
  workspaceBytesSnapshot: z.number().int().nonnegative(),
  workspaceSnapshotAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type BackofficeUsage = z.infer<typeof BackofficeUsageSchema>;

export const BackofficeEffectiveEntitlementSchema = z.object({
  effectivePlan: BillingPlanSchema,
  effectiveSource: BackofficeEntitlementSourceSchema,
  baselinePlan: BillingPlanSchema,
  planOverride: BillingPlanSchema.nullable(),
  currentPeriodStart: z.string(),
  currentPeriodEnd: z.string(),
  quotaOverride: BillingPlanQuotaSchema.partial().nullable(),
  quotas: BillingPlanQuotaSchema,
  activeSubscriptions: z.array(BillingSubscriptionSummarySchema),
});
export type BackofficeEffectiveEntitlement = z.infer<
  typeof BackofficeEffectiveEntitlementSchema
>;

export const BackofficeUserListItemSchema = z.object({
  user: BackofficeUserSummarySchema,
  effectivePlan: BillingPlanSchema,
  effectiveSource: BackofficeEntitlementSourceSchema,
  subscription: BillingSubscriptionSummarySchema.nullable(),
  usage: BackofficeUsageSchema.nullable(),
  updatedAt: z.string(),
});
export type BackofficeUserListItem = z.infer<
  typeof BackofficeUserListItemSchema
>;

export const BackofficeUserListResponseSchema = z.object({
  items: z.array(BackofficeUserListItemSchema),
  nextCursor: z.string().nullable(),
});
export type BackofficeUserListResponse = z.infer<
  typeof BackofficeUserListResponseSchema
>;

export const BackofficeSetPlanRequestSchema = z
  .object({
    plan: BillingPlanSchema,
  })
  .strict();
export type BackofficeSetPlanRequest = z.infer<
  typeof BackofficeSetPlanRequestSchema
>;

export const BackofficeSubscriptionPaymentSchema = z.object({
  provider: z.string(),
  transactionId: z.string(),
  productId: z.string().nullable(),
  periodStart: z.string(),
  periodEnd: z.string(),
  amount: z.number().nullable(),
  currency: z.string().nullable(),
  environment: z.string(),
  store: z.string().nullable(),
  refundedAt: z.string().nullable(),
});
export type BackofficeSubscriptionPayment = z.infer<
  typeof BackofficeSubscriptionPaymentSchema
>;

export interface BackofficeSubscriptionPaymentTotal {
  environment: string;
  currency: string;
  amount: number;
  count: number;
}

export function sumSubscriptionPayments(
  payments: readonly BackofficeSubscriptionPayment[],
): BackofficeSubscriptionPaymentTotal[] {
  const totals = new Map<string, BackofficeSubscriptionPaymentTotal>();
  for (const { environment, currency, amount, refundedAt } of payments) {
    if (refundedAt || amount == null || !currency) continue;
    const key = `${environment}:${currency}`;
    const total = totals.get(key);
    totals.set(key, {
      environment,
      currency,
      amount: (total?.amount ?? 0) + amount,
      count: (total?.count ?? 0) + 1,
    });
  }
  return [...totals.values()];
}

export const BackofficeUserDetailResponseSchema = z.object({
  user: BackofficeUserSummarySchema,
  entitlement: BackofficeEffectiveEntitlementSchema,
  usage: BackofficeUsageSchema.nullable(),
  usageHistory: z.array(BackofficeUsageSchema),
  subscriptionPayments: z.array(BackofficeSubscriptionPaymentSchema),
});
export type BackofficeUserDetailResponse = z.infer<
  typeof BackofficeUserDetailResponseSchema
>;

export const BackofficeMeResponseSchema = z.object({
  admin: z.boolean(),
  email: z.string(),
});
export type BackofficeMeResponse = z.infer<typeof BackofficeMeResponseSchema>;

export const BackofficeAgentScheduleSchema = SchedulerStateSchema.extend({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
});
export type BackofficeAgentSchedule = z.infer<
  typeof BackofficeAgentScheduleSchema
>;

export const BackofficeSchedulesQuerySchema = z.strictObject({
  scope: z.enum(["active", "all"]).default("active"),
  cursor: z.string().max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});
export type BackofficeSchedulesQuery = z.infer<
  typeof BackofficeSchedulesQuerySchema
>;

export const BackofficeSchedulesResponseSchema = z.object({
  observedAt: z.iso.datetime(),
  user: SchedulerStateSchema,
  agentRuns: z.object({
    items: z.array(BackofficeAgentScheduleSchema),
    nextCursor: z.string().nullable(),
    error: z.string().nullable(),
  }),
});
export type BackofficeSchedulesResponse = z.infer<
  typeof BackofficeSchedulesResponseSchema
>;

export const BackofficeScheduleActionRequestSchema = z.strictObject({
  action: z.enum(["wake", "reconcile"]),
});
export type BackofficeScheduleActionRequest = z.infer<
  typeof BackofficeScheduleActionRequestSchema
>;

export const BackofficeScheduleActionResponseSchema = z.object({
  accepted: z.literal(true),
});

export const BackofficeWorkLoopResponseSchema = z.object({
  status: z.enum(["missing", "outdated", "current"]),
});
export type BackofficeWorkLoopResponse = z.infer<
  typeof BackofficeWorkLoopResponseSchema
>;

export const BackofficeReportStatusSchema = z.enum(["open", "reviewed"]);
export type BackofficeReportStatus = z.infer<
  typeof BackofficeReportStatusSchema
>;

export const BackofficeReportsQuerySchema = z.strictObject({
  status: BackofficeReportStatusSchema.default("open"),
});

export const BackofficeReportSchema = z.object({
  id: z.string(),
  userId: z.string(),
  userEmail: z.string().nullable(),
  commentId: z.string().nullable(),
  agentTaskId: z.string().nullable(),
  reason: z.string(),
  details: z.string(),
  content: z.string(),
  status: z.string(),
  createdAt: z.string(),
  reviewedAt: z.string().nullable(),
});
export type BackofficeReport = z.infer<typeof BackofficeReportSchema>;

export const BackofficeReportsResponseSchema = z.array(BackofficeReportSchema);

export const BackofficeSandboxSchema = z.object({
  sandboxKey: z.string(),
  hasBackup: z.boolean(),
  createdAt: z.string(),
  lastUsedAt: z.string(),
});
export type BackofficeSandbox = z.infer<typeof BackofficeSandboxSchema>;

export const BackofficeSandboxesResponseSchema = z.array(
  BackofficeSandboxSchema,
);
