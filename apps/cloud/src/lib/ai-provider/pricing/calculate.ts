import {
  modelPriceSchema,
  type ModelPrice,
  type PriceRates,
  type PricingSource,
} from "./catalog";
import type { AiMode } from "../types";

export interface AiTokenUsage {
  raw?: unknown;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  inputTokenDetails?: {
    noCacheTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  outputTokenDetails?: { textTokens?: number; reasoningTokens?: number };
}

export interface CostTokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
}

export interface AiUsageCost {
  kind?: "web_search" | "sandbox";
  sandbox?: {
    key: string;
    sessionId: string;
    from: number;
    to: number;
    cpuSeconds: number;
    cpuSource: "measured" | "estimated" | "mixed";
    estimatedCpuSeconds?: number;
    memoryGibSeconds: number;
    diskGbSeconds: number;
    durableObjectGbSeconds: number;
    rates: { cpu: number; memory: number; disk: number; durableObject: number };
    costMultiplier: number;
    credits: number;
    billingPeriodStart?: string;
  };
  requests?: { count: number; unitCostUsd: number };
  mode?: AiMode;
  status: "calculated" | "unknown";
  method?: "reported" | "calculated" | "estimated";
  provider: string;
  model: string;
  version: string | null;
  source: PricingSource;
  actualProvider?: string;
  endpoint?: string;
  requestId?: string;
  totalUsd: number | null;
  reason?: string;
  tokens?: CostTokens;
  rates?: PriceRates;
  contextTier?: number;
  breakdown?: CostTokens;
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Takes actual AI SDK usage; totals already INCLUDE cached/reasoning tokens. */
export function calculateUsageCost(input: {
  provider: string;
  includesCacheWritesInNoCacheTokens?: boolean;
  model: string;
  version: string | null;
  source: PricingSource;
  actualProvider?: string;
  endpoint?: string;
  reason?: string;
  price?: ModelPrice;
  reportedCost?: { totalUsd: unknown };
  usage: AiTokenUsage | undefined;
}): AiUsageCost {
  const identity = {
    method: input.reportedCost
      ? ("reported" as const)
      : ("calculated" as const),
    provider: input.provider,
    model: input.model,
    version: input.version,
    source: input.source,
    actualProvider: input.actualProvider,
    endpoint: input.endpoint,
  };
  const unknown = (reason: string): AiUsageCost => ({
    ...identity,
    status: "unknown",
    totalUsd: null,
    reason,
  });
  const { usage } = input;
  if (!usage || !count(usage.inputTokens) || !count(usage.outputTokens))
    return unknown("missing_or_invalid_usage");
  const cacheRead =
    usage.inputTokenDetails?.cacheReadTokens ?? usage.cachedInputTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  const reasoning =
    usage.outputTokenDetails?.reasoningTokens ?? usage.reasoningTokens ?? 0;
  if (![cacheRead, cacheWrite, reasoning].every(count))
    return unknown("invalid_token_details");
  const tokens: CostTokens = {
    input: usage.inputTokens - cacheRead - cacheWrite,
    cacheRead,
    cacheWrite,
    output: usage.outputTokens - reasoning,
    reasoning,
  };
  let noCache = usage.inputTokenDetails?.noCacheTokens;
  // Legacy OpenRouter SDK usage includes cache writes in noCacheTokens. Accept
  // it alongside the disjoint breakdown produced by the shared chat adapter.
  if (
    input.includesCacheWritesInNoCacheTokens &&
    noCache === usage.inputTokens - cacheRead
  ) {
    noCache -= cacheWrite;
  }
  if (
    !Object.values(tokens).every(count) ||
    (noCache != null && noCache !== tokens.input) ||
    (usage.outputTokenDetails?.textTokens != null &&
      usage.outputTokenDetails.textTokens !== tokens.output)
  ) {
    return unknown("inconsistent_token_details");
  }
  if (input.reportedCost) {
    const { totalUsd } = input.reportedCost;
    if (
      typeof totalUsd !== "number" ||
      !Number.isFinite(totalUsd) ||
      totalUsd < 0
    )
      return { ...unknown("missing_or_invalid_reported_cost"), tokens };
    return { ...identity, status: "calculated", totalUsd, tokens };
  }
  if (!input.price)
    return { ...unknown(input.reason ?? "missing_model_price"), tokens };
  const parsed = modelPriceSchema.safeParse(input.price);
  if (!parsed.success) return { ...unknown("invalid_model_price"), tokens };
  const price = parsed.data;

  let rates: PriceRates = price;
  let contextTier = 0;
  if (price.tiers?.length) {
    for (const tier of price.tiers) {
      if (usage.inputTokens > tier.tier.size && tier.tier.size >= contextTier) {
        rates = tier;
        contextTier = tier.tier.size;
      }
    }
  }
  if (
    (cacheRead > 0 && rates.cache_read == null) ||
    (cacheWrite > 0 && rates.cache_write == null)
  ) {
    return { ...unknown("missing_cache_price"), tokens };
  }
  const breakdown: CostTokens = {
    input: (tokens.input * rates.input) / 1_000_000,
    cacheRead: (cacheRead * (rates.cache_read ?? 0)) / 1_000_000,
    cacheWrite: (cacheWrite * (rates.cache_write ?? 0)) / 1_000_000,
    output: (tokens.output * rates.output) / 1_000_000,
    reasoning: (reasoning * (rates.reasoning ?? rates.output)) / 1_000_000,
  };
  const totalUsd = Object.values(breakdown).reduce(
    (sum, cost) => sum + cost,
    0,
  );
  if (!Number.isFinite(totalUsd)) return unknown("cost_overflow");
  return {
    ...identity,
    status: "calculated",
    totalUsd,
    tokens,
    breakdown,
    contextTier,
    rates: {
      input: rates.input,
      output: rates.output,
      cache_read: rates.cache_read,
      cache_write: rates.cache_write,
      reasoning: rates.reasoning,
    },
  };
}
