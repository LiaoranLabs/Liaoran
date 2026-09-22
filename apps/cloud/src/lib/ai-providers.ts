import {
  aiRequestHeaders,
  readAiConfiguration,
  requireAiBinding,
  type AiMode,
} from "./ai-config";
import { readCatalogResponse } from "./ai-pricing/catalog";
import { compatibleChatModel } from "./compatible-chat";
import type { LanguageModel } from "ai";
import { z } from "zod";

export interface ProviderModel {
  id: string;
  name: string;
}

export async function listModels(
  providerName: string,
  env: unknown,
): Promise<ProviderModel[]> {
  const configuration = readAiConfiguration(env);
  const binding = configuration.normal;
  if (binding.provider !== providerName)
    throw new Error("AI provider and model are controlled by AI_PROVIDER");
  const get = async (url: string | URL) =>
    readCatalogResponse(
      await fetch(url, {
        headers: aiRequestHeaders(binding),
        signal: AbortSignal.timeout(20_000),
      }),
    );
  if (binding.provider === "openrouter") {
    const { data } = z
      .object({
        data: z.array(
          z.object({
            id: z.string().min(1),
            name: z.string().optional(),
          }),
        ),
      })
      .parse(await get(`${binding.baseUrl}/models`));
    return [
      ...new Map(
        data.map((m) => [m.id, { id: m.id, name: m.name ?? m.id }]),
      ).values(),
    ];
  }
  // Workers AI search lists hosted models. Include configured third-party chat
  // models too: they are absent from that API but use the same HTTP runtime.
  const models = new Map<string, ProviderModel>();
  for (const mode of ["normal", "energy"] as const) {
    const selected = configuration[mode];
    if (selected?.provider === "cloudflare")
      models.set(selected.model, { id: selected.model, name: selected.model });
  }
  const url = new URL(`${binding.baseUrl}/models/search`);
  url.searchParams.set("per_page", "100");
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    url.searchParams.set("page", String(page));
    const raw = z
      .object({
        success: z.boolean(),
        result: z.array(
          z.object({
            name: z.string(),
            task: z.object({ name: z.string() }).optional(),
          }),
        ),
        result_info: z
          .object({ total_pages: z.number().int().min(1).max(100).optional() })
          .optional(),
      })
      .parse(await get(url));
    if (!raw.success) throw new Error("Cloudflare model search failed");
    for (const model of raw.result) {
      if (model.task?.name.toLowerCase().includes("text generation"))
        models.set(model.name, { id: model.name, name: model.name });
    }
    pages = raw.result_info?.total_pages ?? 1;
  }
  return [...models.values()];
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
  return compatibleChatModel(requireAiBinding(env, mode));
}
