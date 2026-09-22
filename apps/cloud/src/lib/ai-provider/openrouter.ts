import { z } from "zod";
import { compatibleChatConfig } from "./compatible-chat.ts";
import { getModelCatalog, normalizeApiRoot, postDecision } from "./http.ts";
import { OpenRouterChatModel } from "./openrouter-chat.ts";
import type {
  AiProviderAdapter,
  UsageCostContext,
  UsageCostSource,
} from "./provider.ts";
import type { AiBinding, DecisionInput, ProviderModel } from "./types.ts";
import { asRecord } from "./usage-receipt.ts";

const modelCatalogSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1), name: z.string().optional() })),
});

export class OpenRouterProvider implements AiProviderAdapter {
  readonly id = "openrouter";
  readonly includesCacheWritesInNoCacheTokens = true;

  normalizeBaseUrl(baseUrl?: string): string {
    return normalizeApiRoot(baseUrl ?? "https://openrouter.ai/api/v1", /\/v1$/);
  }

  requestHeaders(binding: AiBinding): Record<string, string> {
    return { Authorization: `Bearer ${binding.apiKey}` };
  }

  createChatModel(binding: AiBinding): OpenRouterChatModel {
    return new OpenRouterChatModel(binding.model, {
      ...compatibleChatConfig(
        binding,
        binding.baseUrl,
        this.requestHeaders(binding),
      ),
      transformRequestBody: (body: Record<string, unknown>) => ({
        ...body,
        messages: (body.messages as Record<string, unknown>[]).map(
          ({ reasoning_content, ...message }) => {
            if (reasoning_content && !message.reasoning_details) {
              message.reasoning = reasoning_content;
            }
            return message;
          },
        ),
      }),
    });
  }

  async listModels(binding: AiBinding): Promise<ProviderModel[]> {
    const { data } = modelCatalogSchema.parse(
      await getModelCatalog(
        `${binding.baseUrl}/models`,
        this.requestHeaders(binding),
      ),
    );
    const models = new Map<string, ProviderModel>();
    for (const { id, name } of data) {
      models.set(id, { id, name: name ?? id });
    }
    return [...models.values()];
  }

  evaluateDecision(binding: AiBinding, input: DecisionInput): Promise<unknown> {
    return postDecision(
      `${binding.baseUrl}/systemone`,
      this.requestHeaders(binding),
      { model: binding.model, ...input },
    );
  }

  async resolveCostSource({
    usage,
    providerMetadata,
  }: UsageCostContext): Promise<UsageCostSource> {
    const raw = asRecord(usage?.raw);
    const metadata = asRecord(asRecord(providerMetadata)?.openrouter);
    // An invalid raw cost must never fall back to metadata or estimated prices.
    const totalUsd =
      raw && Object.hasOwn(raw, "cost")
        ? raw.cost
        : asRecord(metadata?.usage)?.cost;
    return { source: this.id, version: null, reportedCost: { totalUsd } };
  }
}
