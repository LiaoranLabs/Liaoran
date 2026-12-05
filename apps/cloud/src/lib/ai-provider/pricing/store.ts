import { PostgresStore } from "../../../db/postgres.ts";
import { log } from "../../log.ts";
import { getAiProvider } from "../index.ts";
import type { AiMode, AiProviderEnvironment } from "../types.ts";
import type { ResolvedModelPrice } from "./catalog.ts";
import {
  readLatestModelPrice,
  saveModelPrice,
  type StoredModelPrice,
} from "./repository.ts";
import {
  fetchModelPriceUpdate,
  readPricingTarget,
  readPricingTargets,
  type PricingTarget,
} from "./sync.ts";

type PriceEnv = Pick<Env, "HYPERDRIVE"> & AiProviderEnvironment;
type PriceSyncResult = Awaited<ReturnType<typeof saveModelPrice>>;

export async function syncModelPrices(
  env: PriceEnv,
  target: PricingTarget = readPricingTarget(env),
): Promise<PriceSyncResult> {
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

export function selectModelPrice(row: StoredModelPrice): ResolvedModelPrice {
  const base = {
    version: row.id,
    source: row.source,
  };
  // Catalog rows are keyed by the requested model, not an upstream snapshot.
  const endpoints = row.pricing.endpoints.filter((entry) =>
    entry.models.includes(row.model),
  );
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
): Promise<ResolvedModelPrice> {
  const configured = await loadModelPrice(env, provider, model);
  return configured
    ? selectModelPrice(configured)
    : {
        source: getAiProvider(provider).id,
        version: null,
        reason: "missing_model_price",
      };
}

/** Check the configured model's billing rates before inference. */
export async function checkModelPricing(
  env: PriceEnv,
  mode: AiMode = "normal",
): Promise<PricingTarget & { reason?: string }> {
  const target = readPricingTarget(env, mode);
  if (!getAiProvider(target.provider).usesStoredPrices) return target;
  try {
    const configured = await loadModelPrice(env, target.provider, target.model);
    if (!configured) return { ...target, reason: "missing_model_price" };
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
  const policy = getAiProvider(provider);
  if (!policy.usesStoredPrices)
    throw new Error("Provider does not use model prices");
  const source = policy.id;
  // Indexed lookup of one model's latest version. No catalog cache or sync-state table.
  let row = await readLatestModelPrice(new PostgresStore(env.HYPERDRIVE), {
    provider,
    model,
    source,
  });
  if (!row) {
    const target = targets.find(
      (target) => target.provider === provider && target.model === model,
    );
    if (target) row = (await syncModelPrices(env, target)).row;
  }
  return row;
}

/** A failed source must not prevent another configured mode from updating. */
export async function syncConfiguredModelPrices(
  env: PriceEnv,
): Promise<PromiseSettledResult<PriceSyncResult>[]> {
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
