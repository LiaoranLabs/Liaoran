import { CloudflareProvider } from "./cloudflare.ts";
import { CustomProvider } from "./custom.ts";
import { OpenRouterProvider } from "./openrouter.ts";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import type { AiProviderAdapter } from "./provider.ts";
import { toolFilesMiddleware } from "./tool-files.ts";
import type { AiBinding, AiProviderId } from "./types.ts";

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

export function createChatModel(binding: AiBinding): LanguageModelV4 {
  return wrapLanguageModel({
    model: getAiProvider(binding.provider).createChatModel(binding),
    middleware: toolFilesMiddleware,
  });
}
