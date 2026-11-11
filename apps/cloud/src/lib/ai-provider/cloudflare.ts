import { OpenAICompatibleChatLanguageModel } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import {
  CLOUDFLARE_API_PATH,
  fetchCloudflarePrices,
  unsupportedUsageReason,
} from "./cloudflare-pricing.ts";
import { compatibleChatConfig } from "./compatible-chat.ts";
import { getModelCatalog, normalizeApiRoot } from "./http.ts";
import type {
  AiProviderAdapter,
  ModelPriceSource,
  UsageCostContext,
  UsageCostSource,
} from "./provider.ts";
import type { AiBinding, ProviderModel } from "./types.ts";

const modelCatalogSchema = z.object({
  success: z.boolean(),
  result: z.array(
    z.object({
      name: z.string(),
      task: z.object({ name: z.string() }).optional(),
    }),
  ),
  result_info: z
    .object({ total_pages: z.number().int().min(1).max(100).optional() })
    .optional(),
});

export class CloudflareProvider implements AiProviderAdapter {
  readonly id = "cloudflare";
  readonly includesCacheWritesInNoCacheTokens = false;
  readonly modelPrices: ModelPriceSource = { fetch: fetchCloudflarePrices };

  normalizeBaseUrl(baseUrl?: string): string {
    return normalizeApiRoot(baseUrl ?? "", CLOUDFLARE_API_PATH);
  }

  requestHeaders(binding: AiBinding): Record<string, string> {
    return {
      Authorization: `Bearer ${binding.apiKey}`,
      "cf-aig-gateway-id": "default",
      "cf-aig-skip-cache": "true",
    };
  }

  createChatModel(binding: AiBinding): OpenAICompatibleChatLanguageModel {
    return new OpenAICompatibleChatLanguageModel(
      binding.model,
      compatibleChatConfig(
        binding,
        `${binding.baseUrl}/v1`,
        this.requestHeaders(binding),
      ),
    );
  }

  async listModels(
    binding: AiBinding,
    configuredChatBindings: readonly AiBinding[],
  ): Promise<ProviderModel[]> {
    // Hosted search omits third-party models that also use the chat endpoint.
    const models = new Map<string, ProviderModel>();
    for (const selected of configuredChatBindings) {
      if (selected.provider === this.id)
        models.set(selected.model, { id: selected.model, name: selected.model });
    }
    const url = new URL(`${binding.baseUrl}/models/search`);
    url.searchParams.set("per_page", "100");
    let pages = 1;
    for (let page = 1; page <= pages; page++) {
      url.searchParams.set("page", String(page));
      const raw = modelCatalogSchema.parse(
        await getModelCatalog(url, this.requestHeaders(binding)),
      );
      if (!raw.success) throw new Error("Cloudflare model search failed");
      for (const model of raw.result) {
        if (model.task?.name.toLowerCase().includes("text generation"))
          models.set(model.name, { id: model.name, name: model.name });
      }
      pages = raw.result_info?.total_pages ?? 1;
    }
    return [...models.values()];
  }

  async resolveCostSource({
    usage,
    providerMetadata,
    loadModelPrice,
  }: UsageCostContext): Promise<UsageCostSource> {
    return {
      ...(await loadModelPrice()),
      usageError: unsupportedUsageReason(usage, providerMetadata),
    };
  }
}
