import { saveModelPrice } from "../src/lib/ai-provider/pricing/repository";
import type { ModelPrice } from "../src/lib/ai-provider/pricing/catalog";
import { globalStore, withTestAdmin } from "./postgres-helpers";

export const cloudflareBinding = {
  provider: "cloudflare" as const,
  model: "test-model",
  baseUrl: "https://api.cloudflare.com/client/v4/accounts/test-account/ai",
  apiKey: "private-cf-token",
};
export const partnerCatalog = {
  model_id: "openai/gpt-4.1",
  provider_id: "openai",
  pricing: {
    "Input tokens (per 1M)": 0.042,
    "Output tokens (per 1M)": 0,
    "Cached input tokens (per 1M)": 0,
  },
};
export const clefModel = "@cf/cloudflare/clef";
export const clefInputPrice = 0.24;
export const clefSearch = {
  success: true,
  result: {
    data: [
      {
        id: `workers-ai/${clefModel}`,
        pricing: { prompt: String(clefInputPrice / 1_000_000), completion: "0" },
      },
    ],
  },
};
/** Test database price records, using the same versioned repository as sync. */
export async function seedModelPrice(
  provider: "cloudflare" | "openrouter",
  model: string,
  rates: ModelPrice,
  actualProvider = provider === "cloudflare" ? "Cloudflare" : "Serving vendor",
  aliases: string[] = [],
) {
  return saveModelPrice(globalStore(), {
    provider,
    model,
    source: provider,
    fetchedAt: new Date().toISOString(),
    pricing: {
      endpoints: [
        {
          provider: actualProvider,
          tag: actualProvider.toLowerCase(),
          models: [model, ...aliases],
          rates,
        },
      ],
    },
  });
}

export async function clearModelPrices(model?: string) {
  await withTestAdmin((client) =>
    model
      ? client.query("DELETE FROM ai_models WHERE model = $1", [model])
      : client.query("DELETE FROM ai_models"),
  );
}
