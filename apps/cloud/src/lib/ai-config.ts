import { z } from "zod";

export const AiModeSchema = z.enum(["normal", "decision", "energy"]);
export type AiMode = z.infer<typeof AiModeSchema>;
export const AiProviderSchema = z.enum(["cloudflare", "openrouter"]);
export type AiProvider = z.infer<typeof AiProviderSchema>;

const binding = z
  .object({
    provider: AiProviderSchema,
    model: z.string().trim().min(1),
    apiKey: z.string().trim().min(1),
    baseUrl: z.string().trim().min(1).optional(),
  })
  .strict()
  .transform((value, ctx) => {
    const baseUrl = (
      value.baseUrl ??
      (value.provider === "openrouter" ? "https://openrouter.ai/api/v1" : "")
    ).replace(/\/+$/, "");
    try {
      const url = new URL(baseUrl);
      const validPath =
        value.provider === "cloudflare"
          ? /\/accounts\/[a-zA-Z0-9_-]+\/ai$/.test(url.pathname)
          : url.pathname.endsWith("/v1");
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        baseUrl.includes("?") ||
        baseUrl.includes("#") ||
        !validPath
      )
        throw new Error();
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid provider API root" });
      return z.NEVER;
    }
    return { ...value, baseUrl };
  });
const configuration = z
  .object({
    normal: binding,
    decision: binding.optional(),
    energy: binding.optional(),
  })
  .strict();
export type AiBinding = z.infer<typeof binding>;

export function readAiConfiguration(
  env: unknown,
): z.infer<typeof configuration> {
  try {
    const values = env as {
      AI_PROVIDER?: unknown;
      AI_PRICING_OVERRIDES_JSON?: unknown;
    } | null;
    // Reject retired deployment overrides instead of silently ignoring a price policy.
    if (values?.AI_PRICING_OVERRIDES_JSON !== undefined) throw new Error();
    const raw = values?.AI_PROVIDER;
    if (typeof raw !== "string") throw new Error();
    return configuration.parse(JSON.parse(raw));
  } catch {
    // Configuration contains secrets; never include parser excerpts.
    throw new Error(
      "AI_PROVIDER requires normal and optional decision/energy modes with cloudflare or openrouter, model, apiKey and a valid baseUrl; legacy providers and price overrides are unsupported",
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

export function aiRequestHeaders(binding: AiBinding): Record<string, string> {
  return {
    Authorization: `Bearer ${binding.apiKey}`,
    ...(binding.provider === "cloudflare"
      ? { "cf-aig-gateway-id": "default", "cf-aig-skip-cache": "true" }
      : {}),
  };
}

export function cloudflareAccountId(binding: AiBinding): string {
  const account = new URL(binding.baseUrl).pathname.match(
    /\/accounts\/([a-zA-Z0-9_-]+)\/ai$/,
  )?.[1];
  if (binding.provider !== "cloudflare" || !account)
    throw new Error("Invalid Cloudflare account API root");
  return account;
}
