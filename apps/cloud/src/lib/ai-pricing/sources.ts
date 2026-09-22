import { cloudflareCatalogPrices } from "./cloudflare-catalog.ts";
import { cloudflareAccountId, readAiConfiguration } from "../ai-config.ts";
import { z } from "zod";
import {
  readCatalogResponse,
  type EndpointPrice,
  type ModelPrice,
  type ModelPricing,
  type PricingSource,
} from "./catalog.ts";
import { readPricingTarget, type PricingTarget } from "./target.ts";

export interface PricingEnvironment {
  AI_PROVIDER?: unknown;
}
export interface ModelPriceUpdate extends PricingTarget {
  source: PricingSource;
  pricing: ModelPricing;
  fetchedAt: string;
}
const object = z.record(z.string(), z.unknown());
const tokenRate = z
  .union([
    z
      .string()
      .regex(/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i)
      .transform(Number),
    z.number(),
  ])
  .pipe(z.number().finite().nonnegative());
const fields = {
  prompt: "input",
  completion: "output",
  input_cache_read: "cache_read",
  input_cache_write: "cache_write",
  internal_reasoning: "reasoning",
} as const;

/** Marketplace prices are USD/token; the calculator uses USD/million tokens. */
function normalizeRates(
  raw: unknown,
): Pick<EndpointPrice, "rates" | "reason" | "unsupportedPricing"> {
  const pricing = object.parse(raw);
  const rates: ModelPrice = {
    input: tokenRate.parse(pricing.prompt) * 1_000_000,
    output: tokenRate.parse(pricing.completion) * 1_000_000,
  };
  for (const [key, destination] of Object.entries(fields)) {
    if (pricing[key] != null)
      rates[destination] = tokenRate.parse(pricing[key]) * 1_000_000;
  }
  // Discount is informational: the quoted rates already incorporate it.
  // Preserve unsupported extra charges/conditional rules rather than underbilling.
  const extra = Object.entries(pricing).some(([key, value]) => {
    if (Object.hasOwn(fields, key) || key === "discount" || value == null)
      return false;
    if (Array.isArray(value) && value.length === 0) return false;
    const number = tokenRate.safeParse(value);
    return !number.success || number.data !== 0;
  });
  return extra
    ? { reason: "unsupported_pricing_rules", unsupportedPricing: pricing }
    : { rates };
}
async function get(url: URL | string, token?: string): Promise<unknown> {
  return readCatalogResponse(
    await fetch(url, {
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    }),
  );
}
async function openRouterPrices(model: string): Promise<ModelPricing> {
  const path = model.split("/").map(encodeURIComponent).join("/");
  const result = z
    .object({
      data: z.object({
        id: z.string(),
        endpoints: z.array(
          z.object({
            name: z.string(),
            model_id: z.string(),
            provider_name: z.string(),
            tag: z.string(),
            pricing: z.unknown(),
          }),
        ),
      }),
    })
    .parse(await get(`https://openrouter.ai/api/v1/models/${path}/endpoints`));
  // Uptime, latency and other volatile catalog metadata do not create price versions.
  const endpoints = result.data.endpoints
    .map((endpoint): EndpointPrice => ({
      provider: endpoint.provider_name,
      tag: endpoint.tag,
      models: [
        ...new Set([
          model,
          result.data.id,
          endpoint.model_id,
          ...endpoint.name.split(" | ").slice(1),
        ]),
      ].sort(),
      ...normalizeRates(endpoint.pricing),
    }))
    .sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  if (!endpoints.length)
    throw new Error(`No OpenRouter endpoints for ${model}`);
  return { endpoints };
}
const cloudflareModel = z.object({ id: z.string(), pricing: z.unknown() });
async function cloudflarePrices(
  env: PricingEnvironment,
  model: string,
): Promise<ModelPricing> {
  if (!model.startsWith("@")) return cloudflareCatalogPrices(model);
  const binding = Object.values(readAiConfiguration(env)).find(
    (entry) => entry.provider === "cloudflare" && entry.model === model,
  );
  if (!binding)
    throw new Error("Cloudflare pricing requires a configured model");
  const url = new URL(
    `https://api.cloudflare.com/client/v4/accounts/${cloudflareAccountId(binding)}/ai/models/search`,
  );
  url.searchParams.set("format", "openrouter");
  url.searchParams.set("search", model);
  url.searchParams.set("per_page", "100");
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    url.searchParams.set("page", String(page));
    const raw = object.parse(await get(url, binding.apiKey));
    if (raw.success === false)
      throw new Error("Cloudflare model search failed");
    const wrapped = raw.result;
    const models = z
      .array(cloudflareModel)
      .parse(
        raw.data ??
          (Array.isArray(wrapped) ? wrapped : object.parse(wrapped).data),
      );
    const found = models.find(
      (entry) => entry.id.replace(/^workers-ai\//, "") === model,
    );
    if (found)
      return {
        endpoints: [
          {
            provider: "Cloudflare",
            tag: "cloudflare",
            models: [model],
            ...normalizeRates(found.pricing),
          },
        ],
      };
    const info = z
      .object({ total_pages: z.number().int().min(1).max(100).optional() })
      .optional()
      .parse(raw.result_info);
    pages = info?.total_pages ?? 1;
  }
  throw new Error(`Cloudflare returned no exact model match for ${model}`);
}
export async function fetchModelPriceUpdate(
  env: PricingEnvironment,
  target: PricingTarget = readPricingTarget(env),
): Promise<ModelPriceUpdate> {
  const fetchedAt = new Date().toISOString();
  let pricing: ModelPricing;
  let source: PricingSource;
  if (target.provider === "openrouter") {
    source = "openrouter";
    pricing = await openRouterPrices(target.model);
  } else if (target.provider === "cloudflare") {
    source = "cloudflare";
    pricing = await cloudflarePrices(env, target.model);
  } else {
    throw new Error(
      "Only Cloudflare and OpenRouter official prices are supported",
    );
  }
  return { ...target, pricing, source, fetchedAt };
}
