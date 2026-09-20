import { z } from "zod";

const configuration = z.object({
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  pricingProvider: z.string().trim().min(1).optional(),
  pricingModel: z.string().trim().min(1).optional(),
});

export interface PricingTarget {
  provider: string;
  model: string;
}

/** Only the server's enabled model is synchronized; never the model picker catalog. */
export function readPricingTarget(env: {
  AI_PROVIDER?: unknown;
}): PricingTarget {
  if (typeof env.AI_PROVIDER !== "string")
    throw new Error("AI_PROVIDER is not configured on the server");
  let binding: z.infer<typeof configuration>;
  try {
    binding = configuration.parse(JSON.parse(env.AI_PROVIDER));
  } catch {
    // AI_PROVIDER may contain an API key; never log JSON parser excerpts.
    throw new Error("AI_PROVIDER must be valid JSON with a provider and model");
  }
  const aliases: Record<string, string> = {
    "workers-ai": "cloudflare-workers-ai",
    claude: "anthropic",
  };
  return {
    provider:
      binding.pricingProvider ?? aliases[binding.provider] ?? binding.provider,
    model: binding.pricingModel ?? binding.model,
  };
}
