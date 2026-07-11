import { z } from "zod";
import {
  BillingPlanQuotaSchema,
  BillingPlanSchema,
  BillingSubscriptionSummarySchema,
} from "./billing/usage.ts";

export const BackofficeEntitlementSourceSchema = z.enum([
  "subscription",
  "baseline_override",
]);
export type BackofficeEntitlementSource = z.infer<
  typeof BackofficeEntitlementSourceSchema
>;

export const BackofficeUserSortBySchema = z.enum([
  "createdAt",
  "updatedAt",
]);
export type BackofficeUserSortBy = z.infer<typeof BackofficeUserSortBySchema>;
const BackofficeUserSortByQuerySchema = z.preprocess(
  (value) => (value === "all" || value === "" ? undefined : value),
  BackofficeUserSortBySchema.optional(),
);

export const BackofficeUserListQuerySchema = z
  .object({
    search: z.string().trim().optional(),
    plan: BillingPlanSchema.optional(),
    provider: z.enum(["stripe", "revenuecat", "none"]).optional(),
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

export const BackofficeUserSummarySchema = z
  .object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
    image: z.string().nullable(),
    // Cloudflare Durable Object id for this user's UserData DO (persisted
    // do_id). Null until backfilled; optional for older payloads.
    doId: z.string().nullable().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
export type BackofficeUserSummary = z.infer<typeof BackofficeUserSummarySchema>;

export const BackofficeUsageSnapshotSchema = z.object({
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  plan: BillingPlanSchema.nullable(),
  aiCreditsUsed: z.number().finite().nonnegative(),
  aiInputTokens: z.number().int().nonnegative(),
  aiOutputTokens: z.number().int().nonnegative(),
  aiCacheReadTokens: z.number().int().nonnegative(),
  aiCost: z.number().nonnegative(),
  aiRunCount: z.number().int().nonnegative(),
  workspaceBytesSnapshot: z.number().int().nonnegative(),
  workspaceSnapshotAt: z.string().nullable(),
  syncedAt: z.string().nullable(),
});
export type BackofficeUsageSnapshot = z.infer<
  typeof BackofficeUsageSnapshotSchema
>;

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
  usage: BackofficeUsageSnapshotSchema.nullable(),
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

export const BackofficeUserDetailResponseSchema = z.object({
  user: BackofficeUserSummarySchema,
  entitlement: BackofficeEffectiveEntitlementSchema,
  usage: BackofficeUsageSnapshotSchema.nullable(),
});
export type BackofficeUserDetailResponse = z.infer<
  typeof BackofficeUserDetailResponseSchema
>;

export const BackofficeMeResponseSchema = z.object({
  admin: z.boolean(),
  email: z.string(),
});
export type BackofficeMeResponse = z.infer<typeof BackofficeMeResponseSchema>;
