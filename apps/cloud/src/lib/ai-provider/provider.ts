import type { LanguageModel } from "ai";
import type { AiTokenUsage } from "./pricing/calculate.ts";
import type { ModelPricing, ResolvedModelPrice } from "./pricing/catalog.ts";
import type {
  AiBinding,
  AiProviderId,
  DecisionInput,
  ProviderModel,
} from "./types.ts";

export interface ModelPriceSource {
  readonly fetch: (binding: AiBinding) => Promise<ModelPricing>;
}

export interface DecisionModelSource {
  supports(model: string): boolean;
  evaluate(binding: AiBinding, input: DecisionInput): Promise<unknown>;
}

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
  createChatModel(binding: AiBinding): LanguageModel;
  listModels(
    binding: AiBinding,
    configuredChatBindings: readonly AiBinding[],
  ): Promise<ProviderModel[]>;

  readonly includesCacheWritesInNoCacheTokens: boolean;
  readonly decisionModel?: DecisionModelSource;
  // Providers that report actual costs do not need synchronized model prices.
  readonly modelPrices?: ModelPriceSource;
  resolveCostSource(context: UsageCostContext): Promise<UsageCostSource>;
}
