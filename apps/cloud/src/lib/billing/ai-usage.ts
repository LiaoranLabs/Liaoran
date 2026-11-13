import {
  AI_CREDIT_QUOTA_EXHAUSTED_MESSAGE,
  PURCHASED_CREDIT_DEBT_MESSAGE,
} from "@liaoran/shared/agent/billing-block";
import type { AiMode } from "../ai-config";
import { assertAiConsent } from "../../services/ai-consent";
import type { StepContext } from "@cloudflare/think";
import { billingCreditBalance, type BillingPlanQuota } from "@liaoran/shared";
import { and, desc, eq, gt, lte, sql } from "drizzle-orm";

import type { TenantDb } from "../../db";
import * as schema from "../../db/schema/tenant";
import * as agentTaskService from "../../services/agent-task";
import { errorMessage, log } from "../log";
import type {
  AiTokenUsage,
  AiUsageCost,
} from "../ai-provider/pricing/calculate";
import { checkModelPricing } from "../ai-provider/pricing/store";
import { resolveUsageCost } from "../ai-provider/usage-cost";
import { calculateAiCredits, readAiCreditRules } from "./config";
import { readPurchasedCreditBalance } from "./credits";
import { recordAiUsageCost } from "./usage-costs";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
  type ResolvedUserEntitlement,
} from "./entitlements";
import {
  BillingLimitError,
  entitlementBillingError,
  errorDetails,
} from "./errors";
import {
  getOrCreateCurrentUsagePeriod,
  incrementAiUsagePeriod,
  type UsagePeriod,
} from "./usage-periods";

type CurrentUsagePeriod = Awaited<
  ReturnType<typeof getOrCreateCurrentUsagePeriod>
>;

export interface NormalizedAiUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cost: number;
  modelId?: string | null;
  pricing?: AiUsageCost;
}

export interface AiStartContext {
  entitlement: ResolvedUserEntitlement;
  quota: BillingPlanQuota;
  usage: CurrentUsagePeriod;
}

function normalizeTokenCount(value: unknown): number {
  const numberValue = typeof value === "number" ? value : Number.NaN;
  if (
    !Number.isFinite(numberValue) ||
    numberValue < 0 ||
    !Number.isSafeInteger(Math.floor(numberValue))
  ) {
    return 0;
  }

  return Math.floor(numberValue);
}

function normalizeModelId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function modelPricingBillingError(
  {
    provider,
    model,
    reason = "pricing_unavailable",
  }: Pick<AiUsageCost, "provider" | "model" | "reason">,
  details: Record<string, unknown>,
): BillingLimitError {
  return new BillingLimitError(
    "billing_config_invalid",
    `AI usage cost is unavailable for ${provider}/${model} (${reason}).`,
    { ...details, provider, model, reason },
  );
}

export async function persistStepUsage(
  db: TenantDb,
  agentTaskId: string,
  ctx: StepContext,
  logTag: string,
  env: Env,
  mode: AiMode = "normal",
): Promise<void> {
  const now = new Date();
  const usage = await priceAiUsage(
    env,
    normalizeStepUsage(ctx),
    ctx.usage,
    ctx.providerMetadata,
    ctx.response?.id,
    mode,
  );
  await recordAiUsage({
    env,
    db,
    agentTaskId,
    usage,
    now,
    logTag,
  });
  // Keep the actual usage for audit, but never complete an unbillable step.
  if (usage.pricing?.status === "unknown")
    throw modelPricingBillingError(usage.pricing, { agentTaskId });
}

export async function priceAiUsage(
  env: Env,
  normalized: NormalizedAiUsage,
  usage: AiTokenUsage | undefined,
  providerMetadata?: unknown,
  requestId?: string,
  mode: AiMode = "normal",
): Promise<NormalizedAiUsage & { pricing: AiUsageCost }> {
  const pricing = await resolveUsageCost(env, {
    mode,
    usage: usage
      ? {
          ...usage,
          cachedInputTokens:
            usage.cachedInputTokens ?? normalized.cacheReadTokens,
        }
      : undefined,
    responseModel: normalized.modelId,
    providerMetadata,
    requestId,
  });
  // Null audit cost distinguishes unknown usage from free usage. Only known
  // dollars contribute to task totals; persistStepUsage rejects unknown costs.
  return { ...normalized, cost: pricing.totalUsd ?? 0, pricing };
}

export function normalizeStepUsage(ctx: StepContext): NormalizedAiUsage {
  const explicitCacheReadTokens =
    ctx.usage?.inputTokenDetails?.cacheReadTokens ??
    (ctx.usage as { cachedInputTokens?: unknown } | undefined)
      ?.cachedInputTokens;
  const anthropicCacheReadTokens = (
    ctx.providerMetadata?.anthropic as
      { cacheReadInputTokens?: unknown } | undefined
  )?.cacheReadInputTokens;

  return {
    inputTokens: normalizeTokenCount(ctx.usage?.inputTokens),
    outputTokens: normalizeTokenCount(ctx.usage?.outputTokens),
    cacheReadTokens:
      explicitCacheReadTokens == null
        ? normalizeTokenCount(anthropicCacheReadTokens)
        : normalizeTokenCount(explicitCacheReadTokens),
    cost: 0,
    modelId: normalizeModelId(ctx.response?.modelId),
  };
}

export async function assertCanSpendCredits(
  env: Pick<
    Env,
    "HYPERDRIVE" | "BILLING_PLAN_QUOTAS_JSON" | "AI_CREDIT_RULES_JSON"
  >,
  userId: string,
  db: TenantDb,
  now = new Date(),
): Promise<AiStartContext> {
  let entitlement: ResolvedUserEntitlement;
  try {
    entitlement = await resolveUserEntitlement(env.HYPERDRIVE, userId, now);
  } catch (error) {
    throw entitlementBillingError(userId, error);
  }

  let quota: BillingPlanQuota;
  try {
    quota = resolvePlanQuota(env, entitlement);
  } catch (error) {
    throw new BillingLimitError(
      "billing_config_invalid",
      "Billing quota configuration is invalid",
      {
        userId,
        plan: entitlement.plan,
        ...errorDetails(error),
      },
    );
  }

  try {
    readAiCreditRules(env);
  } catch (error) {
    throw new BillingLimitError(
      "billing_config_invalid",
      "Billing credit rules configuration is invalid",
      {
        userId,
        plan: entitlement.plan,
        ...errorDetails(error),
      },
    );
  }

  let usage: CurrentUsagePeriod;
  try {
    usage = await getOrCreateCurrentUsagePeriod(db, entitlement.period);
  } catch (error) {
    throw new BillingLimitError(
      "billing_entitlement_unavailable",
      "Billing usage period is unavailable",
      {
        userId,
        periodStart: entitlement.period.start.toISOString(),
        periodEnd: entitlement.period.end.toISOString(),
        ...errorDetails(error),
      },
    );
  }

  const purchased = await readPurchasedCreditBalance(db);
  const balance = billingCreditBalance({
    quotas: quota,
    usage,
    purchasedCredits: purchased,
  });
  if (balance.available <= 0) {
    throw new BillingLimitError(
      "ai_credits_exhausted",
      purchased.debt > 0
        ? PURCHASED_CREDIT_DEBT_MESSAGE
        : AI_CREDIT_QUOTA_EXHAUSTED_MESSAGE,
      {
        userId,
        plan: entitlement.plan,
        periodStart: entitlement.period.start.toISOString(),
        periodEnd: entitlement.period.end.toISOString(),
        aiCreditsUsed: usage.aiCreditsUsed,
        aiCreditsQuota: quota.aiCredits,
        purchasedCreditsRemaining: purchased.remaining,
        purchasedCreditsDebt: purchased.debt,
      },
    );
  }

  return { entitlement, quota, usage };
}

export async function assertCanStartAi(
  env: Parameters<typeof assertCanSpendCredits>[0] & Pick<Env, "AI_PROVIDER">,
  userId: string,
  db: TenantDb,
  now = new Date(),
  mode: AiMode = "normal",
): Promise<AiStartContext> {
  await assertAiConsent(env.HYPERDRIVE, userId);
  const context = await assertCanSpendCredits(env, userId, db, now);
  let pricing;
  try {
    pricing = await checkModelPricing(env, mode);
  } catch {
    throw new BillingLimitError(
      "billing_config_invalid",
      "AI model price configuration is invalid",
      { userId },
    );
  }
  if (pricing.reason !== undefined)
    throw modelPricingBillingError(pricing, { userId });

  return context;
}

export interface RecordAiUsageInput {
  env: Env;
  db: TenantDb;
  agentTaskId: string;
  usage: NormalizedAiUsage;
  now?: Date;
  logTag?: string;
  receiptId?: string;
}

/** Task totals, period charges and optional details commit together. */
export async function recordAiUsage(input: RecordAiUsageInput): Promise<{
  creditsDelta: number;
}> {
  const { db, env, agentTaskId, usage } = input;
  for (const count of [
    usage.inputTokens,
    usage.outputTokens,
    usage.cacheReadTokens,
  ]) {
    if (!Number.isSafeInteger(count) || count < 0)
      throw new Error("Invalid AI usage token count");
  }
  if (!Number.isFinite(usage.cost) || usage.cost < 0)
    throw new Error("Invalid AI usage cost");
  const now = input.now ?? new Date();
  const rules = readAiCreditRules(env);
  // Resolve the billing period before opening the tenant transaction.
  let period: UsagePeriod | undefined;
  try {
    const { period: chargePeriod, allowance } = await resolveCreditUsagePeriod(
      env,
      db,
      now,
    );
    period = chargePeriod;
    return await db.sqlTransaction(async () => {
      // The tenant transaction lock serializes concurrent parent/sub-agent calls.
      // Late responses continue to bill soft-deleted tasks.
      const task = await agentTaskService.getAgentTask(db, agentTaskId, {
        includeDeleted: true,
      });
      if (!task)
        throw new Error(`AI usage task does not exist: ${agentTaskId}`);
      const recorded = await recordAiUsageCost({
        env,
        db,
        agentTaskId,
        receiptId: input.receiptId,
        pricing: usage.pricing,
        createdAt: now.toISOString(),
      });
      if (!recorded) return { creditsDelta: 0 };
      const multiplier = task.creditMultiplier ?? rules.costMultiplier;
      const settledCost = task.settledCost + usage.cost;
      // Round the cumulative settled cost so tiny responses share one rounding
      // allowance. Historical usage outside settled_* is not caught up here.
      const creditsCharged =
        usage.cost === 0
          ? task.creditsCharged
          : Math.max(
              task.creditsCharged,
              calculateAiCredits(settledCost, {
                ...rules,
                costMultiplier: multiplier,
              }),
            );
      const creditsDelta = Number(
        (creditsCharged - task.creditsCharged).toFixed(6),
      );
      await db
        .update(schema.agentTasks)
        .set({
          totalInputTokens: sql`coalesce(${schema.agentTasks.totalInputTokens}, 0) + ${usage.inputTokens}`,
          totalOutputTokens: sql`coalesce(${schema.agentTasks.totalOutputTokens}, 0) + ${usage.outputTokens}`,
          totalCacheReadTokens: sql`coalesce(${schema.agentTasks.totalCacheReadTokens}, 0) + ${usage.cacheReadTokens}`,
          totalCost: sql`coalesce(${schema.agentTasks.totalCost}, 0) + ${usage.cost}`,
          settledInputTokens: sql`${schema.agentTasks.settledInputTokens} + ${usage.inputTokens}`,
          settledOutputTokens: sql`${schema.agentTasks.settledOutputTokens} + ${usage.outputTokens}`,
          settledCacheReadTokens: sql`${schema.agentTasks.settledCacheReadTokens} + ${usage.cacheReadTokens}`,
          settledCost,
          creditsCharged,
          creditMultiplier: multiplier,
          usageUpdatedAt: now.toISOString(),
          usageSettledAt: now.toISOString(),
          ...(usage.modelId ? { modelId: usage.modelId } : {}),
        })
        .where(eq(schema.agentTasks.id, agentTaskId));
      await incrementAiUsagePeriod(
        db,
        chargePeriod,
        {
          credits: creditsDelta,
          cost: usage.cost,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          runCount: Number(!usage.pricing?.kind && creditsDelta > 0),
        },
        allowance,
      );
      return { creditsDelta };
    });
  } catch (error) {
    // Only failures log the recovery payload, including when details are off.
    log.error(input.logTag ?? "billing", "AI usage transaction failed", error, {
      userId: db.userId,
      agentTaskId,
      receiptId: input.receiptId,
      usage,
      occurredAt: now.toISOString(),
      period,
      error: errorMessage(error),
    });
    throw error;
  }
}

export async function resolveCreditUsagePeriod(
  env: Pick<Env, "HYPERDRIVE" | "BILLING_PLAN_QUOTAS_JSON">,
  db: TenantDb,
  now: Date,
): Promise<{ period: UsagePeriod; allowance: number }> {
  const entitlement = await resolveUserEntitlement(
    env.HYPERDRIVE,
    db.userId,
    now,
  );
  const allowance = resolvePlanQuota(env, entitlement).aiCredits;
  if (now >= entitlement.period.start)
    return { period: entitlement.period, allowance };
  // A delayed response can arrive after another request advanced the
  // entitlement. Use its original period, never the new month's allowance.
  const [historical] = await db
    .select()
    .from(schema.usagePeriods)
    .where(
      and(
        lte(schema.usagePeriods.periodStart, now.toISOString()),
        gt(schema.usagePeriods.periodEnd, now.toISOString()),
      ),
    )
    .orderBy(desc(schema.usagePeriods.periodStart))
    .limit(1);
  if (!historical)
    throw new Error("AI usage has no billing period for its timestamp");
  return {
    period: {
      start: new Date(historical.periodStart),
      end: new Date(historical.periodEnd),
    },
    allowance,
  };
}
