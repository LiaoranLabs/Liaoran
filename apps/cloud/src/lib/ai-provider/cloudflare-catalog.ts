import { z } from "zod";
import type { ModelPricing } from "./pricing/catalog.ts";
import { readBoundedText } from "./http.ts";

export function cloudflareCatalogUrl(model: string): string {
  if (!/^[a-z0-9_-]+\/[a-zA-Z0-9_.:-]+$/.test(model))
    throw new Error("Invalid Cloudflare catalog model ID");
  return `https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/catalog-models/${encodeURIComponent(model.replace("/", "-"))}.json`;
}
const rate = z.number().finite().nonnegative();
const catalogSchema = z.object({
  model_id: z.string(),
  provider_id: z.string(),
  pricing: z
    .object({
      "Input tokens (per 1M)": rate,
      "Output tokens (per 1M)": rate,
      "Cached input tokens (per 1M)": rate.optional(),
      "Cache creation tokens (per 1M)": rate.optional(),
    })
    .strict(),
});

export function parseCloudflareCatalogPrice(
  raw: unknown,
  model: string,
): ModelPricing {
  const { model_id, provider_id, pricing } = catalogSchema.parse(raw);
  if (model_id !== model || provider_id !== model.split("/")[0])
    throw new Error("Cloudflare catalog identity mismatch");
  return {
    endpoints: [
      {
        provider: "Cloudflare",
        tag: "cloudflare",
        models: [model],
        rates: {
          input: pricing["Input tokens (per 1M)"],
          output: pricing["Output tokens (per 1M)"],
          ...(pricing["Cached input tokens (per 1M)"] != null
            ? { cache_read: pricing["Cached input tokens (per 1M)"] }
            : {}),
          ...(pricing["Cache creation tokens (per 1M)"] != null
            ? { cache_write: pricing["Cache creation tokens (per 1M)"] }
            : {}),
        },
      },
    ],
  };
}

/** Official third-party catalog; never substitute the upstream provider's price. */
export async function cloudflareCatalogPrices(
  model: string,
): Promise<ModelPricing> {
  const response = await fetch(cloudflareCatalogUrl(model), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  return parseCloudflareCatalogPrice(
    JSON.parse(await readBoundedText(response, 2 * 1024 * 1024)),
    model,
  );
}
