import { z } from "zod";
import {
  AiProviderSchema,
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
const decisionBinding = binding.refine((value) =>
  Boolean(getAiProvider(value.provider).decisionModel?.supports(value.model)),
);
const configuration = z
  .object({
    normal: binding,
    decision: decisionBinding.optional(),
    energy: binding.optional(),
  })
  .strict();

export function readAiConfiguration(
  env: unknown,
): z.infer<typeof configuration> {
  try {
    const values = env as { AI_PROVIDER?: unknown } | null;
    const raw = values?.AI_PROVIDER;
    if (typeof raw !== "string") throw new Error();
    return configuration.parse(JSON.parse(raw));
  } catch {
    // Configuration contains secrets; never include parser excerpts.
    throw new Error(
      `AI_PROVIDER requires normal and optional decision/energy modes with ${AiProviderSchema.options.join(" or ")}, model, apiKey and a valid baseUrl; decision requires a hosted decision model (@cf/cloudflare/clef or @cf/cloudflare/clef-flash); legacy providers and pricingProvider/pricingModel fields are unsupported`,
    );
  }
}

export function requireAiBinding(
  env: unknown,
  mode: AiMode = "normal",
): AiBinding {
  const selected = readAiConfiguration(env)[mode];
  if (!selected)
    throw new Error(`AI_PROVIDER.${mode} is not configured on the server`);
  return selected;
}
