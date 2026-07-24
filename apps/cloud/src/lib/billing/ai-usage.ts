import type { BillingPlanQuota } from "@liaoran/shared";
import type { StepContext } from "@cloudflare/think";
import { and, sql } from "drizzle-orm";

import * as schema from "../../db/user/schema";
import * as agentTaskService from "../../services/agent-task";
import { errorMessage, log } from "../log";
import type { UserDb } from "../user-db";
import { calculateAiCredits, priceAiUsageDelta, readAiCreditRules } from "./config";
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
  reverseAiUsagePeriodSettlementDelta,
  CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS,
  syncCurrentUsageSnapshotToControlBestEffort,
} from "./usage-periods";

type CurrentUsagePeriod = Awaited<
  ReturnType<typeof getOrCreateCurrentUsagePeriod>
>;

export interface NormalizedAiUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cost: number;
  turnCount: number;
  modelId?: string | null;
}

export interface AiStartContext {
  entitlement: ResolvedUserEntitlement;
  quota: BillingPlanQuota;
  usage: CurrentUsagePeriod;
}

export interface SettleAgentTaskUsageInput {
  env: Env;
  userId: string;
  db: UserDb;
  agentTaskId: string;
  now?: Date;
  syncControlSnapshot?: boolean;
}

export interface SettleAgentTaskUsageResult {
  settled: boolean;
  creditsDelta: number;
}

export interface SettleUnsettledCurrentPeriodAgentTasksInput {
  env: Env;
  userId: string;
  db: UserDb;
  entitlement: ResolvedUserEntitlement;
  now?: Date;
  syncControlSnapshot?: boolean;
}

export interface SettleUnsettledCurrentPeriodAgentTasksResult {
  attempted: number;
  settled: number;
  creditsDelta: number;
}

const COST_METADATA_KEYS = [
  "cost",
  "totalCost",
  "total_cost",
  "costUsd",
  "cost_usd",
  "actualCost",
  "actual_cost",
  "actualCostUsd",
  "actual_cost_usd",
  "estimatedCost",
  "estimated_cost",
  "aiGatewayCost",
  "ai_gateway_cost",
  "cfAigCost",
  "cf-aig-cost",
  "cf-aig-cost-usd",
];

const COST_METADATA_NESTED_KEYS = [
  "usage",
  "billing",
  "costs",
  "gateway",
  "aiGateway",
  "ai_gateway",
  "cfAiGateway",
];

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

function addTokenCounts(a: unknown, b: unknown): number {
  const sum = normalizeTokenCount(a) + normalizeTokenCount(b);
  return sum <= Number.MAX_SAFE_INTEGER ? sum : Number.MAX_SAFE_INTEGER;
}

function normalizeCost(value: unknown): number {
  const numberValue =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(numberValue) || numberValue < 0) {
    return 0;
  }

  return numberValue;
}

function addCosts(a: unknown, b: unknown): number {
  const sum = normalizeCost(a) + normalizeCost(b);
  return Number.isFinite(sum) ? sum : 0;
}

function normalizeModelId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function readCostFromRecord(record: Record<string, unknown>): number {
  for (const key of COST_METADATA_KEYS) {
    const cost = normalizeCost(record[key]);
    if (cost > 0) return cost;
  }

  for (const key of COST_METADATA_NESTED_KEYS) {
    const nested = asRecord(record[key]);
    if (!nested) continue;
    const cost = readCostFromRecord(nested);
    if (cost > 0) return cost;
  }

  return 0;
}

export function readCloudflareAiGatewayCost(providerMetadata: unknown): number {
  const metadata = asRecord(providerMetadata);
  if (!metadata) return 0;

  const directCost = readCostFromRecord(metadata);
  if (directCost > 0) return directCost;

  for (const value of Object.values(metadata)) {
    const providerRecord = asRecord(value);
    if (!providerRecord) continue;
    const cost = readCostFromRecord(providerRecord);
    if (cost > 0) return cost;
  }

  return 0;
}

type UsageLike = {
  inputTokens?: unknown;
  outputTokens?: unknown;
  cachedInputTokens?: unknown;
  raw?: unknown;
  inputTokenDetails?: {
    cacheReadTokens?: unknown;
  } | null;
};

function readActualAiCost(
  usage: UsageLike | null | undefined,
  providerMetadata: unknown,
): number {
  const metadataCost = readCloudflareAiGatewayCost(providerMetadata);
  if (metadataCost > 0) return metadataCost;

  const rawUsage = asRecord(usage?.raw);
  return rawUsage ? readCostFromRecord(rawUsage) : 0;
}

function normalizeUsageFields(
  usage: UsageLike | null | undefined,
  providerMetadata: unknown,
  modelId: unknown,
): NormalizedAiUsage {
  return {
    inputTokens: normalizeTokenCount(usage?.inputTokens),
    outputTokens: normalizeTokenCount(usage?.outputTokens),
    cacheReadTokens: normalizeTokenCount(
      usage?.inputTokenDetails?.cacheReadTokens ??
        usage?.cachedInputTokens,
    ),
    cost: readActualAiCost(usage, providerMetadata),
    turnCount: 0,
    modelId: normalizeModelId(modelId),
  };
}

/**
 * Persist one inference step's spend as an atomic SQL increment on the
 * agent_task row, swallowing (but logging) failures so a billing
 * hiccup never kills the run. Both LiaoranTaskAgent and
 * LiaoranSubAgent bill through this — identical timing by
 * construction, and eviction / stop / maxSteps can't lose recorded
 * spend because nothing is held in memory.
 */
export async function persistStepUsage(
  db: UserDb,
  agentTaskId: string,
  ctx: StepContext,
  logTag: string,
): Promise<void> {
  try {
    await agentTaskService.addAgentTaskUsage(
      db,
      agentTaskId,
      normalizeStepUsage(ctx),
    );
  } catch (err) {
    log.warn(logTag, "step usage persistence failed", {
      agentTaskId,
      error: errorMessage(err),
    });
  }
}

export function normalizeStepUsage(ctx: StepContext): NormalizedAiUsage {
  const explicitCacheReadTokens =
    ctx.usage?.inputTokenDetails?.cacheReadTokens ??
    (ctx.usage as { cachedInputTokens?: unknown } | undefined)
      ?.cachedInputTokens;
  const anthropicCacheReadTokens = (
    ctx.providerMetadata?.anthropic as
      | { cacheReadInputTokens?: unknown }
      | undefined
  )?.cacheReadInputTokens;
  const usage = normalizeUsageFields(
    ctx.usage,
    ctx.providerMetadata,
    ctx.response?.modelId,
  );

  return {
    ...usage,
    cacheReadTokens:
      explicitCacheReadTokens == null
        ? normalizeTokenCount(anthropicCacheReadTokens)
        : normalizeTokenCount(explicitCacheReadTokens),
    turnCount: 0,
  };
}

export function normalizeGenerateObjectUsage(
  result: unknown,
): NormalizedAiUsage | undefined {
  const record = asRecord(result);
  if (!record) return undefined;

  const usage = (record.totalUsage ?? record.usage) as
    | UsageLike
    | null
    | undefined;
  if (!usage) return undefined;

  const response = asRecord(record.response);
  return normalizeUsageFields(
    usage,
    record.providerMetadata,
    response?.modelId,
  );
}

export function normalizeGenerateTextUsage(
  result: unknown,
): NormalizedAiUsage | undefined {
  const record = asRecord(result);
  if (!record) return undefined;

  const usage = (record.totalUsage ?? record.usage) as
    | UsageLike
    | null
    | undefined;
  if (!usage) return undefined;

  const response = asRecord(record.response);
  return normalizeUsageFields(
    usage,
    record.providerMetadata,
    response?.modelId,
  );
}

export function addNormalizedAiUsage(
  a: NormalizedAiUsage,
  b: NormalizedAiUsage,
): NormalizedAiUsage {
  const latestModelId =
    normalizeModelId(b.modelId) ?? normalizeModelId(a.modelId);

  return {
    inputTokens: addTokenCounts(a.inputTokens, b.inputTokens),
    outputTokens: addTokenCounts(a.outputTokens, b.outputTokens),
    cacheReadTokens: addTokenCounts(a.cacheReadTokens, b.cacheReadTokens),
    cost: addCosts(a.cost, b.cost),
    turnCount: addTokenCounts(a.turnCount, b.turnCount),
    modelId: latestModelId,
  };
}

export async function assertCanStartAi(
  env: Pick<
    Env,
    "liaoran_control" | "BILLING_PLAN_QUOTAS_JSON" | "AI_CREDIT_RULES_JSON"
  >,
  userId: string,
  db: UserDb,
  now = new Date(),
): Promise<AiStartContext> {
  let entitlement: ResolvedUserEntitlement;
  try {
    entitlement = await resolveUserEntitlement(env.liaoran_control, userId, now);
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

  return { entitlement, quota, usage };
}

function usageNumber(value: number | null | undefined): number {
  return value ?? 0;
}

export async function settleAgentTaskUsage(
  input: SettleAgentTaskUsageInput,
): Promise<SettleAgentTaskUsageResult> {
  const row = await agentTaskService.getAgentTask(input.db, input.agentTaskId);
  if (!row) {
    return { settled: false, creditsDelta: 0 };
  }

  const now = input.now ?? new Date();
  const entitlement = await resolveUserEntitlement(
    input.env.liaoran_control,
    input.userId,
    now,
  );
  const rules = readAiCreditRules(input.env);
  const inputTokensDelta = Math.max(
    0,
    usageNumber(row.totalInputTokens) - row.settledInputTokens,
  );
  const outputTokensDelta = Math.max(
    0,
    usageNumber(row.totalOutputTokens) - row.settledOutputTokens,
  );
  const cacheReadTokensDelta = Math.max(
    0,
    usageNumber(row.totalCacheReadTokens) - row.settledCacheReadTokens,
  );
  const costDelta = Math.max(
    0,
    usageNumber(row.totalCost) - row.settledCost,
  );

  // Delta pricing (basis choice + cumulative per-run minimum) lives in
  // config.ts next to calculateAiCredits — pricing policy is its
  // domain; this function owns watermarks and ledger writes.
  const deltaPricedCredits = priceAiUsageDelta(
    {
      cost: costDelta,
      inputTokens: inputTokensDelta,
      outputTokens: outputTokensDelta,
      cacheReadTokens: cacheReadTokensDelta,
    },
    row.creditsCharged,
    rules,
  );
  // Ledger repair: legacy rows whose token watermarks advanced without
  // charging credits price to zero under delta pricing — the whole-row
  // recompute still sees the debt, so charge the larger view. On
  // basis-switched recycled rows (the freeze the delta pricing exists
  // to fix) the recompute sits below the charged watermark and never
  // wins.
  const catchUpCredits = Math.max(
    0,
    calculateAiCredits(row, rules) - row.creditsCharged,
  );
  const creditsDelta = Math.max(deltaPricedCredits, catchUpCredits);

  if (
    creditsDelta === 0 &&
    inputTokensDelta === 0 &&
    outputTokensDelta === 0 &&
    cacheReadTokensDelta === 0 &&
    costDelta === 0
  ) {
    return { settled: false, creditsDelta: 0 };
  }

  const usageDelta = {
    credits: creditsDelta,
    inputTokens: inputTokensDelta,
    outputTokens: outputTokensDelta,
    cacheReadTokens: cacheReadTokensDelta,
    cost: costDelta,
    runCount: creditsDelta > 0 ? 1 : 0,
  };

  await incrementAiUsagePeriod(input.db, entitlement.period, usageDelta);

  let marked: boolean;
  try {
    marked = await agentTaskService.markAgentTaskUsageSettled(input.db, {
      id: row.id,
      expectedCreditsCharged: row.creditsCharged,
      expectedSettledInputTokens: row.settledInputTokens,
      expectedSettledOutputTokens: row.settledOutputTokens,
      expectedSettledCacheReadTokens: row.settledCacheReadTokens,
      expectedSettledCost: row.settledCost,
      creditsCharged: row.creditsCharged + creditsDelta,
      settledInputTokens: row.settledInputTokens + inputTokensDelta,
      settledOutputTokens: row.settledOutputTokens + outputTokensDelta,
      settledCacheReadTokens:
        row.settledCacheReadTokens + cacheReadTokensDelta,
      settledCost: row.settledCost + costDelta,
      usageSettledAt: now.toISOString(),
    });
  } catch (error) {
    await reverseAiUsagePeriodSettlementDelta(
      input.db,
      entitlement.period,
      usageDelta,
    );
    throw error;
  }

  if (!marked) {
    await reverseAiUsagePeriodSettlementDelta(
      input.db,
      entitlement.period,
      usageDelta,
    );
    return { settled: false, creditsDelta: 0 };
  }

  if (input.syncControlSnapshot !== false) {
    await syncCurrentUsageSnapshotToControlBestEffort({
      env: input.env,
      db: input.db,
      entitlement,
      now,
      minIntervalMs: CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS,
      trigger: "agent_task_settlement",
    });
  }

  return { settled: true, creditsDelta };
}

export async function settleUnsettledCurrentPeriodAgentTasks(
  input: SettleUnsettledCurrentPeriodAgentTasksInput,
): Promise<SettleUnsettledCurrentPeriodAgentTasksResult> {
  const periodStart = input.entitlement.period.start.toISOString();
  const periodEnd = input.entitlement.period.end.toISOString();
  const rows = await input.db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .where(
      and(
        sql`(
          coalesce(${schema.agentTasks.usageUpdatedAt}, ${schema.agentTasks.createdAt}) >= ${periodStart}
          AND coalesce(${schema.agentTasks.usageUpdatedAt}, ${schema.agentTasks.createdAt}) < ${periodEnd}
        )`,
        sql`(
          ${schema.agentTasks.usageUpdatedAt} IS NOT NULL
          OR coalesce(${schema.agentTasks.totalInputTokens}, 0) > 0
          OR coalesce(${schema.agentTasks.totalOutputTokens}, 0) > 0
          OR coalesce(${schema.agentTasks.totalCacheReadTokens}, 0) > 0
          OR coalesce(${schema.agentTasks.totalCost}, 0) > 0
        )`,
      ),
    );

  let settled = 0;
  let creditsDelta = 0;
  for (const row of rows) {
    const result = await settleAgentTaskUsage({
      env: input.env,
      userId: input.userId,
      db: input.db,
      agentTaskId: row.id,
      now: input.now,
      syncControlSnapshot: false,
    });
    if (!result.settled) continue;
    settled += 1;
    creditsDelta += result.creditsDelta;
  }

  if (settled > 0 && input.syncControlSnapshot !== false) {
    await syncCurrentUsageSnapshotToControlBestEffort({
      env: input.env,
      db: input.db,
      entitlement: input.entitlement,
      now: input.now,
      minIntervalMs: CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS,
      trigger: "agent_task_batch_settlement",
    });
  }

  return { attempted: rows.length, settled, creditsDelta };
}
