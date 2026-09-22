import { z } from "zod";
import type { AiBinding } from "./types.ts";
import { cloudflareCatalogPrices } from "./cloudflare-catalog.ts";
import { getModelCatalog } from "./http.ts";
import type {
  EndpointPrice,
  ModelPrice,
  ModelPricing,
} from "./pricing/catalog.ts";
import type { AiTokenUsage } from "./pricing/calculate.ts";
import { asRecord } from "./usage-receipt.ts";

export const CLOUDFLARE_API_PATH = /\/accounts\/([a-zA-Z0-9_-]+)\/ai$/;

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

const cloudflareModel = z.object({ id: z.string(), pricing: z.unknown() });
export async function fetchCloudflarePrices(
  binding: AiBinding,
): Promise<ModelPricing> {
  const { model } = binding;
  if (!model.startsWith("@")) return cloudflareCatalogPrices(model);
  const account = new URL(binding.baseUrl).pathname.match(
    CLOUDFLARE_API_PATH,
  )?.[1];
  if (!account) throw new Error("Invalid Cloudflare account API root");
  const url = new URL(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/models/search`,
  );
  url.searchParams.set("format", "openrouter");
  url.searchParams.set("search", model);
  url.searchParams.set("per_page", "100");
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    url.searchParams.set("page", String(page));
    const raw = object.parse(
      await getModelCatalog(url, {
        Accept: "application/json",
        Authorization: `Bearer ${binding.apiKey}`,
      }),
    );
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

export function unsupportedUsageReason(
  usage: AiTokenUsage | undefined,
  metadata: unknown,
): string | null {
  const raw = asRecord(usage?.raw);
  const providers = asRecord(metadata);
  const anthropic = asRecord(providers?.anthropic);
  const openai = asRecord(providers?.openai);
  const serviceTier =
    raw?.service_tier ??
    asRecord(providers?.billing)?.serviceTier ??
    anthropic?.serviceTier ??
    openai?.serviceTier;
  if (
    serviceTier != null &&
    serviceTier !== "standard" &&
    serviceTier !== "default"
  )
    return "unsupported_service_tier";
  const creation = asRecord(raw?.cache_creation);
  if (
    typeof creation?.ephemeral_1h_input_tokens === "number" &&
    creation.ephemeral_1h_input_tokens > 0
  )
    return "unsupported_cache_duration";
  const tools = asRecord(raw?.server_tool_use);
  if (
    tools &&
    Object.values(tools).some((n) => typeof n === "number" && n > 0)
  )
    return "unsupported_server_tool_usage";
  if (
    (Array.isArray(raw?.iterations) && raw.iterations.length > 0) ||
    (Array.isArray(anthropic?.iterations) &&
      anthropic.iterations.length > 0)
  )
    return "unsupported_provider_iterations";
  for (const name of [
    "prompt_tokens_details",
    "completion_tokens_details",
    "input_tokens_details",
    "output_tokens_details",
  ]) {
    const details = asRecord(raw?.[name]);
    if (
      typeof details?.audio_tokens === "number" &&
      details.audio_tokens > 0
    )
      return "unsupported_audio_usage";
  }
  return null;
}
