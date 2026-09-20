import { z } from "zod";

export const MODELS_DEV_URL = "https://models.dev/api.json";

const rate = z.number().finite().nonnegative();
const ratesSchema = z
  .object({
    input: rate,
    output: rate,
    cache_read: rate.optional(),
    cache_write: rate.optional(),
    reasoning: rate.optional(),
    input_audio: rate.optional(),
    output_audio: rate.optional(),
  })
  .strict();

export const modelPriceSchema = ratesSchema
  .extend({
    tiers: z
      .array(
        ratesSchema
          .extend({
            tier: z
              .object({
                type: z.literal("context"),
                size: z.number().int().nonnegative(),
              })
              .strict(),
          })
          .strict(),
      )
      .optional(),
    // models.dev still publishes this compatibility field alongside newer tiers.
    context_over_200k: ratesSchema.optional(),
  })
  .strict()
  .refine((price) => {
    const sizes = price.tiers?.map(({ tier }) => tier.size) ?? [];
    return new Set(sizes).size === sizes.length;
  }, "Duplicate context pricing tiers");

export type ModelPrice = z.infer<typeof modelPriceSchema>;
export type PriceRates = z.infer<typeof ratesSchema>;
export const priceCatalogSchema = z.record(
  z.string(),
  z.record(z.string(), modelPriceSchema),
);
export type PriceCatalog = z.infer<typeof priceCatalogSchema>;

export const endpointPriceSchema = z.object({
  provider: z.string().min(1),
  tag: z.string().min(1),
  models: z.array(z.string().min(1)),
  rates: modelPriceSchema.optional(),
  reason: z.string().optional(),
  // Preserve pricing rules we cannot yet calculate, without losing their history.
  unsupportedPricing: z.record(z.string(), z.unknown()).optional(),
});
export const modelPricingSchema = z.object({
  endpoints: z.array(endpointPriceSchema),
  legacyVersion: z.string().optional(),
});
export type ModelPricing = z.infer<typeof modelPricingSchema>;
export type EndpointPrice = z.infer<typeof endpointPriceSchema>;
export type PricingSource =
  | "cloudflare"
  | "openrouter"
  | "models.dev"
  | "override";

const upstreamSchema = z.record(
  z.string(),
  z.object({
    models: z.record(z.string(), z.object({ cost: z.unknown().optional() })),
  }),
);

/** Retain prices only. Unknown price formats are omitted, never guessed. */
export function extractModelPrices(raw: unknown): PriceCatalog {
  const upstream = upstreamSchema.parse(raw);
  const prices: PriceCatalog = Object.create(null);
  for (const [provider, entry] of Object.entries(upstream)) {
    const models: Record<string, ModelPrice> = Object.create(null);
    for (const [model, data] of Object.entries(entry.models)) {
      const parsed = modelPriceSchema.safeParse(data.cost);
      if (parsed.success) models[model] = parsed.data;
    }
    if (Object.keys(models).length) prices[provider] = models;
  }
  if (!Object.keys(prices).length)
    throw new Error("models.dev returned no valid model prices");
  return prices;
}

export async function pricingVersion(prices: unknown): Promise<string> {
  // Object order is not significant, and PostgreSQL JSONB reorders keys.
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, child]) => [key, canonical(child)]),
      );
    }
    return value;
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonical(prices))),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Bound both download time (at the caller) and memory used by the catalog. */
export async function readCatalogResponse(
  response: Response,
): Promise<unknown> {
  const maxBytes = 16 * 1024 * 1024;
  if (!response.ok)
    throw new Error(`Price source returned HTTP ${response.status}`);
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new Error("Price response exceeds 16 MiB");
  }
  if (!response.body) throw new Error("Price source returned an empty body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("Price response exceeds 16 MiB");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
