import type { AiMode } from "../ai-config";
import { PostgresStore } from "../../db/postgres";
import { log } from "../log";
import { type ModelPrice, type PricingSource } from "./catalog";
import { fetchModelPriceUpdate, type PricingEnvironment } from "./sources";
import {
  readLatestModelPrice,
  saveModelPrice,
  type StoredModelPrice,
} from "./repository";
import {
  readPricingTarget,
  readPricingTargets,
  type PricingTarget,
} from "./target";

type PriceEnv = Pick<Env, "HYPERDRIVE"> & PricingEnvironment;

export async function syncModelPrices(
  env: Pick<Env, "HYPERDRIVE"> & PricingEnvironment,
  target: PricingTarget = readPricingTarget(env),
) {
  // Fetch before taking the database lock; failed downloads leave prices untouched.
  const candidate = await fetchModelPriceUpdate(env, target);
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
  // Cloudflare sells the requested catalog model; the receipt may name its
  // upstream snapshot. Keep that name in the usage audit, not the price identity.
  const responseModel =
    row.provider === "cloudflare" ? row.model : route.responseModel;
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
  return configured
    ? selectModelPrice(configured, route)
    : {
        source: provider === "openrouter" ? "openrouter" : "cloudflare",
        version: null,
        actualProvider: route.provider,
        reason: "missing_model_price",
      };
}

/** Check before inference; OpenRouter's actual endpoint is only known afterwards. */
export async function checkModelPricing(
  env: PriceEnv,
  mode: AiMode = "normal",
): Promise<PricingTarget & { reason?: string }> {
  const target = readPricingTarget(env, mode);
  try {
    const configured = await loadModelPrice(env, target.provider, target.model);
    if (!configured) return { ...target, reason: "missing_model_price" };
    if (target.provider === "openrouter") {
      const endpoints = configured.pricing.endpoints;
      const invalid = endpoints.find((entry) => !entry.rates || entry.reason);
      return endpoints.length && !invalid
        ? target
        : { ...target, reason: invalid?.reason ?? "missing_endpoint_prices" };
    }
    const resolved = selectModelPrice(configured);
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
): Promise<StoredModelPrice | undefined> {
  const targets = readPricingTargets(env);
  if (provider !== "cloudflare" && provider !== "openrouter")
    throw new Error("Unsupported AI price provider");
  const source = provider;
  // Indexed lookup of one model's latest version. No catalog cache or sync-state table.
  let row = await readLatestModelPrice(new PostgresStore(env.HYPERDRIVE), {
    provider,
    model,
  });
  if (!row || row.source !== source) {
    const target = targets.find(
      (target) => target.provider === provider && target.model === model,
    );
    if (target) row = (await syncModelPrices(env, target)).row;
  }
  return row?.source === source ? row : undefined;
}

/** A failed source must not prevent another configured mode from updating. */
export async function syncConfiguredModelPrices(
  env: Pick<Env, "HYPERDRIVE"> & PricingEnvironment,
) {
  const targets = readPricingTargets(env);
  const results = await Promise.allSettled(
    targets.map((target) => syncModelPrices(env, target)),
  );
  let failures = 0;
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") continue;
    failures++;
    log.warn("ai-pricing", "model price sync failed", {
      ...targets[index],
      error: String(result.reason),
    });
  }
  if (failures) throw new Error(`${failures} model price sources failed`);
  return results;
}
