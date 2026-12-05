import { CloudflareProvider } from "./cloudflare.ts";
import { CustomProvider } from "./custom.ts";
import { OpenRouterProvider } from "./openrouter.ts";
import type { AiProviderAdapter } from "./provider.ts";
import type { AiProviderId } from "./types.ts";

// Only stateless adapters live here. Credentials, receipts and DB handles are
// supplied per call; no request or tenant state may be retained by an adapter.
const providers = {
  cloudflare: new CloudflareProvider(),
  openrouter: new OpenRouterProvider(),
  custom: new CustomProvider(),
} satisfies { [P in AiProviderId]: AiProviderAdapter & { readonly id: P } };

export function getAiProvider(provider: string): AiProviderAdapter {
  if (!Object.hasOwn(providers, provider))
    throw new Error("Unsupported AI provider");
  return providers[provider as AiProviderId];
}
