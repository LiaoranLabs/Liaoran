import {
  readAiConfiguration,
  requireAiBinding,
  type AiMode,
} from "./ai-config";
import { getAiProvider } from "./ai-provider/index";
import type { ProviderModel } from "./ai-provider/types";
import type { LanguageModel } from "ai";

export type { ProviderModel } from "./ai-provider/types";

export async function listModels(
  providerName: string,
  env: unknown,
): Promise<ProviderModel[]> {
  const configuration = readAiConfiguration(env);
  const binding = configuration.normal;
  if (binding.provider !== providerName)
    throw new Error("AI provider and model are controlled by AI_PROVIDER");
  return getAiProvider(binding.provider).listModels(binding, [
    configuration.normal,
    ...(configuration.energy ? [configuration.energy] : []),
  ]);
}

export function readAiProviderDefault(
  env: unknown,
  mode: AiMode = "normal",
): { provider: string; model: string } | null {
  try {
    const { provider, model } = requireAiBinding(env, mode);
    return { provider, model };
  } catch {
    return null;
  }
}

export function applyServerProviderProjection<
  T extends
    | {
        botConfig: {
          provider?: string;
          model?: string;
          ollamaBaseUrl?: string;
        } | null;
      }
    | null
    | undefined,
>(env: unknown, agent: T): T {
  if (!agent || !agent.botConfig) return agent;
  const cfg = agent.botConfig;
  const {
    provider: _provider,
    model: _model,
    ollamaBaseUrl: _ollamaBaseUrl,
    ...serverNeutralConfig
  } = cfg;
  const def = readAiProviderDefault(env);
  return {
    ...agent,
    botConfig: {
      ...serverNeutralConfig,
      ...(def ? { provider: def.provider, model: def.model } : {}),
    },
  } as T;
}

const PROVIDER_NOT_CONFIGURED_HTTP = {
  status: 503,
  body: {
    error:
      "AI_PROVIDER is not fully configured on the server. Contact the deployment administrator.",
    code: "provider_not_configured",
  },
} as const;

export function requireDispatchBinding(
  env: unknown,
  mode: AiMode = "normal",
):
  | { ok: true; provider: string; model: string }
  | {
      ok: false;
      status: typeof PROVIDER_NOT_CONFIGURED_HTTP.status;
      body: typeof PROVIDER_NOT_CONFIGURED_HTTP.body;
    } {
  const binding = readAiProviderDefault(env, mode);
  if (binding) return { ok: true, ...binding };
  return { ok: false, ...PROVIDER_NOT_CONFIGURED_HTTP };
}

export function serverConfiguredModel(
  env: unknown,
  mode: "normal" | "energy" = "normal",
): LanguageModel {
  const binding = requireAiBinding(env, mode);
  return getAiProvider(binding.provider).createChatModel(binding);
}
