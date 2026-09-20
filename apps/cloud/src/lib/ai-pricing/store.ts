import { PostgresStore } from "../../db/postgres";
import { log } from "../log";
import {
  priceCatalogSchema,
  pricingVersion,
  type ModelPrice,
  type PricingSource,
} from "./catalog";
import { fetchModelPriceUpdate, type PricingEnvironment } from "./sources";
import {
  readLatestModelPrice,
  saveModelPrice,
  type StoredModelPrice,
} from "./repository";
import { readPricingTarget, type PricingTarget } from "./target";

type PriceEnv = Pick<Env, "HYPERDRIVE" | "AI_PRICING_OVERRIDES_JSON"> &
  PricingEnvironment;

export async function syncModelPrices(
  env: Pick<Env, "HYPERDRIVE"> & PricingEnvironment,
) {
  // Fetch before taking the database lock; failed downloads leave prices untouched.
  const candidate = await fetchModelPriceUpdate(env);
  const result = await saveModelPrice(
    new PostgresStore(env.HYPERDRIVE),
    candidate,
  );
  log.info("ai-pricing", "model price synchronized", {
    provider: result.row.provider,
    model: result.row.model,
    version: result.row.id,
    inserted: result.inserted,
  });
  return result;
}

export interface PricingRoute {
  provider?: string;
  responseModel?: string | null;
}
export interface ResolvedModelPrice {
  price?: ModelPrice;
  version: string | null;
  source: PricingSource;
  actualProvider?: string;
  endpoint?: string;
  reason?: string;
}

export function selectModelPrice(
  row: StoredModelPrice,
  route: PricingRoute = {},
): ResolvedModelPrice {
  const base = {
    version: row.id,
    source: row.source,
    actualProvider: route.provider,
  };
  let endpoints = row.pricing.endpoints;
  const responseModel = route.responseModel;
  if (responseModel)
    endpoints = endpoints.filter((entry) =>
      entry.models.includes(responseModel),
    );
  if (row.provider === "openrouter") {
    if (row.source !== "openrouter")
      return { ...base, reason: "missing_endpoint_prices" };
    if (!route.provider) return { ...base, reason: "missing_serving_provider" };
    const provider = route.provider.trim().toLowerCase();
    endpoints = endpoints.filter(
      (entry) =>
        entry.provider.toLowerCase() === provider ||
        entry.tag.toLowerCase() === provider,
    );
  }
  if (!endpoints.length) return { ...base, reason: "unmatched_model_endpoint" };
  const first = endpoints[0];
  const unsupported = endpoints.find((entry) => entry.reason);
  if (unsupported) return { ...base, reason: unsupported.reason };
  if (
    endpoints.some(
      (entry) => JSON.stringify(entry.rates) !== JSON.stringify(first.rates),
    )
  )
    return { ...base, reason: "ambiguous_endpoint_prices" };
  return {
    ...base,
    price: first.rates,
    actualProvider: first.provider,
    ...(endpoints.length === 1 ? { endpoint: first.tag } : {}),
  };
}

export async function resolveModelPrice(
  env: PriceEnv,
  provider: string,
  model: string,
  route: PricingRoute = {},
): Promise<ResolvedModelPrice> {
  const configured = await loadModelPrice(env, provider, model);
  return "pricing" in configured
    ? selectModelPrice(configured, route)
    : { ...configured, actualProvider: route.provider };
}

/** Check before inference; OpenRouter's actual endpoint is only known afterwards. */
export async function checkModelPricing(
  env: PriceEnv,
): Promise<PricingTarget & { reason?: string }> {
  const target = readPricingTarget(env);
  try {
    const configured = await loadModelPrice(env, target.provider, target.model);
    if ("pricing" in configured && target.provider === "openrouter") {
      const endpoints = configured.pricing.endpoints;
      const invalid = endpoints.find((entry) => !entry.rates || entry.reason);
      return endpoints.length && !invalid
        ? target
        : { ...target, reason: invalid?.reason ?? "missing_endpoint_prices" };
    }
    const resolved =
      "pricing" in configured ? selectModelPrice(configured) : configured;
    return resolved.price
      ? target
      : { ...target, reason: resolved.reason ?? "missing_model_price" };
  } catch {
    return { ...target, reason: "pricing_unavailable" };
  }
}

async function loadModelPrice(
  env: PriceEnv,
  provider: string,
  model: string,
): Promise<ResolvedModelPrice | StoredModelPrice> {
  const raw: unknown = env.AI_PRICING_OVERRIDES_JSON;
  const overrides = priceCatalogSchema.parse(
    typeof raw === "string" ? JSON.parse(raw) : (raw ?? {}),
  );
  const override =
    Object.hasOwn(overrides, provider) &&
    Object.hasOwn(overrides[provider], model)
      ? overrides[provider][model]
      : undefined;
  if (override)
    return {
      price: override,
      source: "override",
      version: await pricingVersion(override),
    };
  const source =
    provider === "openrouter"
      ? "openrouter"
      : provider === "cloudflare-workers-ai"
        ? "cloudflare"
        : "models.dev";
  // Indexed lookup of one model's latest version. No catalog cache or sync-state table.
  let row = await readLatestModelPrice(new PostgresStore(env.HYPERDRIVE), {
    provider,
    model,
  });
  if (
    (!row || row.source !== source) &&
    (source === "openrouter" || source === "cloudflare")
  ) {
    const target = readPricingTarget(env);
    if (target.provider === provider && target.model === model)
      row = (await syncModelPrices(env)).row;
  }
  if (!row || row.source !== source)
    return { source, version: null, reason: "missing_model_price" };
  return row;
}
