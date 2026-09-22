import {
  readAiConfiguration,
  requireAiBinding,
  type AiBinding,
  type AiMode,
} from "../ai-config.ts";

export interface PricingTarget {
  provider: string;
  model: string;
}

export function pricingTarget(binding: AiBinding): PricingTarget {
  return { provider: binding.provider, model: binding.model };
}

export function readPricingTarget(
  env: unknown,
  mode: AiMode = "normal",
): PricingTarget {
  return pricingTarget(requireAiBinding(env, mode));
}

/** Sync only configured modes; never the provider's entire model catalog. */
export function readPricingTargets(env: unknown): PricingTarget[] {
  const targets = Object.values(readAiConfiguration(env)).map(pricingTarget);
  return [
    ...new Map(
      targets.map((target) => [JSON.stringify(target), target]),
    ).values(),
  ];
}
