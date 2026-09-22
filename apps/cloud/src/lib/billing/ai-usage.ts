import type { AiMode } from "../ai-config";
import type { StepContext } from "@cloudflare/think";
import type { BillingPlanQuota } from "@liaoran/shared";
import { and, desc, eq, gt, lte, sql } from "drizzle-orm";

import type { TenantDb } from "../../db";
import * as schema from "../../db/schema/tenant";
import * as agentTaskService from "../../services/agent-task";
import { errorMessage, log } from "../log";
import { readPricingTarget } from "../ai-pricing/target";
import {
  calculateUsageCost,
  type AiTokenUsage,
  type AiUsageCost,
} from "../ai-pricing/calculate";
import { checkModelPricing, resolveModelPrice } from "../ai-pricing/store";
import {
  calculateAiCredits,
  readAiCreditRules,
  readAiUsageDetailMode,
} from "./config";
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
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
    `AI model pricing is unavailable for ${provider}/${model} (${reason}). Configure model prices before running AI.`,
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
): Promise<NormalizedAiUsage> {
  let identity = {
    provider: "unknown",
    model: normalized.modelId ?? "unknown",
  };
  const openrouter = asRecord(asRecord(providerMetadata)?.openrouter);
  const billing = asRecord(asRecord(providerMetadata)?.billing);
  const actualProvider =
    typeof billing?.actualProvider === "string"
      ? billing.actualProvider
      : typeof openrouter?.provider === "string"
        ? openrouter.provider
        : undefined;
  const usageProvider = openrouter ? "openrouter" : undefined;
  const anthropic = asRecord(asRecord(providerMetadata)?.anthropic);
  // Collect usage before any price lookup so failures retain the same breakdown.
  const pricingUsage = usage
    ? {
        ...usage,
        inputTokenDetails: {
          ...usage.inputTokenDetails,
          cacheReadTokens:
            usage.inputTokenDetails?.cacheReadTokens ??
            usage.cachedInputTokens ??
            normalized.cacheReadTokens,
          cacheWriteTokens:
            usage.inputTokenDetails?.cacheWriteTokens ??
            (typeof anthropic?.cacheCreationInputTokens === "number"
              ? anthropic.cacheCreationInputTokens
              : undefined),
        },
      }
    : undefined;
  let pricing: AiUsageCost;
  try {
    // Use the same identity as synchronization, for the selected channel.
    identity = readPricingTarget(env, mode);
    const price = await resolveModelPrice(
      env,
      identity.provider,
      identity.model,
      {
        provider: actualProvider,
        responseModel: normalized.modelId,
      },
    );
    pricing = calculateUsageCost({
      ...identity,
      ...price,
      usageProvider,
      usage: pricingUsage,
    });
    const unsupported = unsupportedUsageReason(usage, providerMetadata);
    if (unsupported)
      pricing = {
        ...pricing,
        status: "unknown",
        totalUsd: null,
        reason: unsupported,
      };
  } catch (error) {
    log.warn("ai-pricing", "usage could not be priced", {
      ...identity,
      error: errorMessage(error),
    });
    pricing = calculateUsageCost({
      ...identity,
      source:
        identity.provider === "openrouter"
          ? "openrouter"
          : identity.provider === "cloudflare"
            ? "cloudflare"
            : "models.dev",
      version: null,
      actualProvider,
      usageProvider,
      usage: pricingUsage,
      reason: "pricing_unavailable",
    });
  }
  if (pricing.status === "unknown")
    log.warn("ai-pricing", "unpriced AI usage", {
      ...identity,
      reason: pricing.reason,
    });
  pricing.mode = mode;
  if (requestId) pricing.requestId = requestId;
  // The nullable cost in the audit record distinguishes unknown usage from free
  // usage. Only calculated dollars contribute to the existing task total.
  return { ...normalized, cost: pricing.totalUsd ?? 0, pricing };
}

function unsupportedUsageReason(
  usage: AiTokenUsage | undefined,
  metadata: unknown,
): string | null {
  const raw = asRecord(usage?.raw);
  const providers = asRecord(metadata);
  const anthropic = asRecord(providers?.anthropic);
  const openai = asRecord(providers?.openai);
  const serviceTier =
    raw?.service_tier ??
    asRecord(providers?.billing)?.serviceTier ??
    anthropic?.serviceTier ??
    openai?.serviceTier;
  if (
    serviceTier != null &&
    serviceTier !== "standard" &&
    serviceTier !== "default"
  )
    return "unsupported_service_tier";
  const creation = asRecord(raw?.cache_creation);
  if (
    typeof creation?.ephemeral_1h_input_tokens === "number" &&
    creation.ephemeral_1h_input_tokens > 0
  )
    return "unsupported_cache_duration";
  const tools = asRecord(raw?.server_tool_use);
  if (tools && Object.values(tools).some((n) => typeof n === "number" && n > 0))
    return "unsupported_server_tool_usage";
  if (
    (Array.isArray(raw?.iterations) && raw.iterations.length > 0) ||
    (Array.isArray(anthropic?.iterations) && anthropic.iterations.length > 0)
  )
    return "unsupported_provider_iterations";
  for (const name of [
    "prompt_tokens_details",
    "completion_tokens_details",
    "input_tokens_details",
    "output_tokens_details",
  ]) {
    const details = asRecord(raw?.[name]);
    if (typeof details?.audio_tokens === "number" && details.audio_tokens > 0)
      return "unsupported_audio_usage";
  }
  return null;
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

export async function assertCanStartAi(
  env: Pick<
    Env,
    | "HYPERDRIVE"
    | "BILLING_PLAN_QUOTAS_JSON"
    | "AI_CREDIT_RULES_JSON"
    | "AI_PROVIDER"
  >,
  userId: string,
  db: TenantDb,
  now = new Date(),
  mode: AiMode = "normal",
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

  if (usage.aiCreditsUsed >= quota.aiCredits) {
    throw new BillingLimitError(
      "ai_credits_exhausted",
      "AI credit quota exhausted for the current billing period",
      {
        userId,
        plan: entitlement.plan,
        periodStart: entitlement.period.start.toISOString(),
        periodEnd: entitlement.period.end.toISOString(),
        aiCreditsUsed: usage.aiCreditsUsed,
        aiCreditsQuota: quota.aiCredits,
      },
    );
  }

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

  return { entitlement, quota, usage };
}

export interface RecordAiUsageInput {
  env: Env;
  db: TenantDb;
  agentTaskId: string;
  usage: NormalizedAiUsage;
  now?: Date;
  logTag?: string;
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
  const detailMode = readAiUsageDetailMode(env);
  // Resolve the billing period before opening the tenant transaction.
  let period: UsagePeriod | undefined;
  try {
    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      db.userId,
      now,
    );
    if (now >= entitlement.period.start) {
      period = entitlement.period;
    } else {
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
      period = {
        start: new Date(historical.periodStart),
        end: new Date(historical.periodEnd),
      };
    }
    const chargePeriod = period;
    return await db.sqlTransaction(async () => {
      // The tenant transaction lock serializes concurrent parent/sub-agent calls.
      // Late responses continue to bill soft-deleted tasks.
      const task = await agentTaskService.getAgentTask(db, agentTaskId, {
        includeDeleted: true,
      });
      if (!task)
        throw new Error(`AI usage task does not exist: ${agentTaskId}`);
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
      await incrementAiUsagePeriod(db, chargePeriod, {
        credits: creditsDelta,
        cost: usage.cost,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        runCount: creditsDelta > 0 ? 1 : 0,
      });
      const pricing = usage.pricing;
      if (
        pricing &&
        detailMode !== "off" &&
        (detailMode === "all" || pricing.status === "unknown")
      ) {
        await db.insert(schema.aiUsageCosts).values({
          agentTaskId,
          provider: pricing.provider,
          model: pricing.model,
          costUsd: pricing.totalUsd,
          pricing,
          createdAt: now.toISOString(),
        });
      }
      return { creditsDelta };
    });
  } catch (error) {
    // Do not retry a delta when COMMIT may have succeeded: there is no per-call
    // deduplication. Surface the error so its outcome can be checked first.
    // Only failures log the recovery payload, including when details are off.
    log.error(input.logTag ?? "billing", "AI usage transaction failed", error, {
      userId: db.userId,
      agentTaskId,
      usage,
      occurredAt: now.toISOString(),
      period,
      error: errorMessage(error),
    });
    throw error;
  }
}
