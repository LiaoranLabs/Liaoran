import { OpenAICompatibleChatLanguageModel } from "@ai-sdk/openai-compatible";
import { z } from "zod";
import {
  CLOUDFLARE_API_PATH,
  fetchCloudflarePrices,
  unsupportedUsageReason,
} from "./cloudflare-pricing.ts";
import { compatibleChatConfig } from "./compatible-chat.ts";
import { getModelCatalog, normalizeApiRoot, postDecision } from "./http.ts";
import type {
  AiProviderAdapter,
  DecisionModelSource,
  ModelPriceSource,
  UsageCostContext,
  UsageCostSource,
} from "./provider.ts";
import type { AiBinding, ProviderModel } from "./types.ts";

const CLEF_MODEL = /^@cf\/cloudflare\/(clef|clef-flash)$/;

function clefVariant(model: string): string {
  const variant = CLEF_MODEL.exec(model)?.[1];
  if (!variant) throw new Error(`${model} is not a Clef decision model`);
  return variant;
}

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

  readonly decisionModel: DecisionModelSource = {
    supports: (model) => CLEF_MODEL.test(model),
    evaluate: async (binding, input) => {
      let raw = await postDecision(
        `${binding.baseUrl}/run/${binding.model}`,
        this.requestHeaders(binding),
        { model: clefVariant(binding.model), ...input },
      );
      // /run may wrap { state: "Completed", result } in a standard REST envelope.
      if (raw && typeof raw === "object" && "success" in raw) {
        if (raw.success !== true || !("result" in raw))
          throw new Error("Cloudflare decision request failed");
        raw = raw.result;
      }
      if (raw && typeof raw === "object" && "state" in raw) {
        if (raw.state !== "Completed" || !("result" in raw))
          throw new Error("Cloudflare decision did not complete");
        return raw.result;
      }
      return raw;
    },
  };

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
