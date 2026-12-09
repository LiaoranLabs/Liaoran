import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { AiTokenUsage } from "./pricing/calculate.ts";
import type { ModelPricing, ResolvedModelPrice } from "./pricing/catalog.ts";
import type { AiBinding, AiProviderId, ProviderModel } from "./types.ts";

export interface UsageCostSource extends ResolvedModelPrice {
  reportedCost?: { totalUsd: unknown };
  usageError?: string | null;
}

export interface UsageCostContext {
  usage?: AiTokenUsage;
  providerMetadata?: unknown;
  loadModelPrice: () => Promise<ResolvedModelPrice>;
}

/** Stateless protocol and billing boundary, selected through one provider registry. */
export interface AiProviderAdapter {
  readonly id: AiProviderId;
  normalizeBaseUrl(baseUrl?: string): string;
  requestHeaders(binding: AiBinding): Record<string, string>;
  createChatModel(binding: AiBinding): LanguageModelV4;
  listModels(
    binding: AiBinding,
    configuredChatBindings: readonly AiBinding[],
  ): Promise<ProviderModel[]>;

  readonly includesCacheWritesInNoCacheTokens: boolean;
  readonly usesStoredPrices: boolean;
  readonly fetchModelPrices?: (binding: AiBinding) => Promise<ModelPricing>;
  resolveCostSource(context: UsageCostContext): Promise<UsageCostSource>;
}
