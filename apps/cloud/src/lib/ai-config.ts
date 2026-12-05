import { z } from "zod";
import {
  AiModeSchema,
  AiProviderSchema,
  normalizeAiMode,
  type AiBinding,
  type AiMode,
} from "./ai-provider/types.ts";
import { getAiProvider } from "./ai-provider/index.ts";

export { AiModeSchema, AiProviderSchema } from "./ai-provider/types.ts";
export type {
  AiBinding,
  AiMode,
  AiProviderId as AiProvider,
} from "./ai-provider/types.ts";

const binding = z
  .object({
    provider: AiProviderSchema,
    model: z.string().trim().min(1),
    apiKey: z.string().trim().min(1),
    baseUrl: z.string().trim().min(1).optional(),
  })
  .strict()
  .transform((value, ctx) => {
    try {
      return {
        ...value,
        baseUrl: getAiProvider(value.provider).normalizeBaseUrl(value.baseUrl),
      };
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid provider API root" });
      return z.NEVER;
    }
  });
const levels = z
  .object({
    low: binding,
    medium: binding.optional(),
    high: binding.optional(),
  })
  .strict();

const legacyConfiguration = z
  .object({
    normal: binding,
    energy: z
      .union([binding, z.partialRecord(AiModeSchema, binding)])
      .optional(),
  })
  .strict()
  .transform(({ normal, energy }) => ({
    low: normal,
    ...(energy && "provider" in energy ? { high: energy } : energy),
  }));

const configuration = z.union([levels, legacyConfiguration]);

export function readAiConfiguration(env: unknown): z.infer<typeof levels> {
  try {
    const values = env as { AI_PROVIDER?: unknown } | null;
    const raw = values?.AI_PROVIDER;
    if (typeof raw !== "string") throw new Error();
    const { decision: _decision, ...modes } = JSON.parse(raw);
    return configuration.parse(modes);
  } catch {
    // Configuration contains secrets; never include parser excerpts.
    throw new Error(
      `AI_PROVIDER requires low and supports optional medium and high bindings with ${AiProviderSchema.options.join(" or ")}, model, apiKey and a valid baseUrl; legacy providers and pricingProvider/pricingModel fields are unsupported`,
    );
  }
}

export function requireAiBinding(
  env: unknown,
  mode?: AiMode,
): AiBinding {
  const level = normalizeAiMode(mode);
  const selected = readAiConfiguration(env)[level];
  if (!selected)
    throw new Error(`AI_PROVIDER.${level} is not configured on the server`);
  return selected;
}
