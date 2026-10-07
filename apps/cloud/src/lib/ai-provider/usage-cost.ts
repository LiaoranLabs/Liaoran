import { errorMessage, log } from "../log.ts";
import { getAiProvider } from "./index.ts";
import { calculateUsageCost, type AiUsageCost } from "./pricing/calculate.ts";
import { resolveModelPrice } from "./pricing/store.ts";
import { readPricingTarget } from "./pricing/sync.ts";
import type { AiProviderEnvironment } from "./types.ts";
import { normalizeUsageReceipt, type AiUsageReceipt } from "./usage-receipt.ts";

export type { AiUsageReceipt } from "./usage-receipt.ts";

/** Resolve one Agent or decision receipt into a known or auditable unknown cost. */
export async function resolveUsageCost(
  env: Pick<Env, "HYPERDRIVE"> & AiProviderEnvironment,
  receipt: AiUsageReceipt,
): Promise<AiUsageCost> {
  const { mode = "normal" } = receipt;
  // Normalize first so a failed lookup still retains the available token details.
  let calculation: Parameters<typeof calculateUsageCost>[0] = {
    provider: "unknown",
    model: receipt.responseModel ?? "unknown",
    source: "unknown",
    version: null,
    ...normalizeUsageReceipt(receipt),
  };
  let usageError: string | null | undefined;
  try {
    const target = readPricingTarget(env, mode);
    const provider = getAiProvider(target.provider);
    calculation = {
      ...calculation,
      ...target,
      source: provider.id,
      includesCacheWritesInNoCacheTokens:
        calculation.includesCacheWritesInNoCacheTokens ||
        provider.includesCacheWritesInNoCacheTokens,
    };
    const { usageError: invalidUsage, ...source } =
      await provider.resolveCostSource({
        usage: calculation.usage,
        providerMetadata: receipt.providerMetadata,
        loadModelPrice: () =>
          resolveModelPrice(env, target.provider, target.model),
      });
    calculation = { ...calculation, ...source };
    usageError = invalidUsage;
  } catch (error) {
    calculation.reason = "pricing_unavailable";
    log.warn("ai-pricing", "usage could not be priced", {
      provider: calculation.provider,
      model: calculation.model,
      error: errorMessage(error),
    });
  }
  // Validate tokens and costs once for either source, including lookup failures.
  let pricing = calculateUsageCost(calculation);
  if (usageError)
    pricing = {
      ...pricing,
      status: "unknown",
      totalUsd: null,
      reason: usageError,
    };
  if (pricing.status === "unknown")
    log.warn("ai-pricing", "unpriced AI usage", {
      provider: pricing.provider,
      model: pricing.model,
      reason: pricing.reason,
    });
  return {
    ...pricing,
    mode,
    ...(receipt.requestId ? { requestId: receipt.requestId } : {}),
  };
}
