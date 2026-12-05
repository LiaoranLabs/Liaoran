import { OpenAICompatibleChatLanguageModel } from "@ai-sdk/openai-compatible";
import { compatibleChatConfig } from "./compatible-chat.ts";
import { normalizeApiRoot } from "./http.ts";
import type { AiProviderAdapter } from "./provider.ts";
import type { AiBinding, ProviderModel } from "./types.ts";
import { storedPriceCostSource } from "./usage-receipt.ts";

export class CustomProvider implements AiProviderAdapter {
  readonly id = "custom";
  readonly includesCacheWritesInNoCacheTokens = false;
  readonly usesStoredPrices = true;
  readonly resolveCostSource = storedPriceCostSource;

  normalizeBaseUrl(baseUrl?: string): string {
    return normalizeApiRoot(baseUrl ?? "");
  }

  requestHeaders(binding: AiBinding): Record<string, string> {
    return { Authorization: `Bearer ${binding.apiKey}` };
  }

  createChatModel(binding: AiBinding): OpenAICompatibleChatLanguageModel {
    return new OpenAICompatibleChatLanguageModel(
      binding.model,
      compatibleChatConfig(
        binding,
        binding.baseUrl,
        this.requestHeaders(binding),
      ),
    );
  }

  async listModels(
    _binding: AiBinding,
    configuredChatBindings: readonly AiBinding[],
  ): Promise<ProviderModel[]> {
    const models = new Set(
      configuredChatBindings
        .filter(({ provider }) => provider === this.id)
        .map(({ model }) => model),
    );
    return Array.from(models, (id) => ({ id, name: id }));
  }
}
