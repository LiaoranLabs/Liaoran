import { readAiConfiguration, requireAiBinding } from "../../ai-config.ts";
import { getAiProvider } from "../index.ts";
import type {
  AiBinding,
  AiMode,
  AiProviderEnvironment,
  AiProviderId,
} from "../types.ts";
import type { ModelPricing } from "./catalog.ts";

export interface PricingTarget {
  provider: string;
  model: string;
}

export interface ModelPriceUpdate extends PricingTarget {
  source: AiProviderId;
  pricing: ModelPricing;
  fetchedAt: string;
}

function pricingTarget(binding: AiBinding): PricingTarget {
  return { provider: binding.provider, model: binding.model };
}

export function readPricingTarget(
  env: unknown,
  mode: AiMode = "normal",
): PricingTarget {
  return pricingTarget(requireAiBinding(env, mode));
}

/** Synchronize only providers that expose a model-price source. */
export function readPricingTargets(env: unknown): PricingTarget[] {
  const targets = new Map<string, PricingTarget>();
  for (const binding of Object.values(readAiConfiguration(env))) {
    if (!getAiProvider(binding.provider).fetchModelPrices) continue;
    const target = pricingTarget(binding);
    targets.set(JSON.stringify(target), target);
  }
  return [...targets.values()];
}

export async function fetchModelPriceUpdate(
  env: AiProviderEnvironment,
  target: PricingTarget = readPricingTarget(env),
): Promise<ModelPriceUpdate> {
  const fetchedAt = new Date().toISOString();
  const provider = getAiProvider(target.provider);
  if (!provider.fetchModelPrices)
    throw new Error(
      `AI billing provider ${provider.id} has no automatic model price source`,
    );
  const binding = Object.values(readAiConfiguration(env)).find(
    (entry) => entry.provider === target.provider && entry.model === target.model,
  );
  if (!binding) throw new Error("Model pricing requires a configured model");
  const pricing = await provider.fetchModelPrices(binding);
  return { ...target, pricing, source: provider.id, fetchedAt };
}
