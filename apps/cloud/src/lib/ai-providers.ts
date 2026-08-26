
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { LanguageModel } from "ai";
import Cloudflare from "cloudflare";
import { createWorkersAI } from "workers-ai-provider";

type ProviderSettings = Record<
  string,
  { apiKey?: string; baseUrl?: string }
>;

export type ProviderAuth =
  | "api-key"
  | "base-url"
  | "api-key-base-url"
  | "managed";


export type ProviderEnv = Pick<
  Env,
  "AI" | "CLOUDFLARE_ACCOUNT_ID" | "CF_API_TOKEN"
>;

export interface ProviderInfo {
  name: string;
  label: string;
  configured: boolean;
  auth: ProviderAuth;
  keyLabel?: string;
  keyPlaceholder?: string;
}

export interface ProviderModel {
  id: string;
  name: string;
}

interface ProviderDef {
  name: string;
  label: string;
  auth: ProviderAuth;
  keyLabel?: string;
  keyPlaceholder?: string;

  requiredBindings?: (keyof ProviderEnv)[];
  listModels: (
    settings: ProviderSettings,
    env?: ProviderEnv,
  ) => Promise<ProviderModel[]>;
  resolveModel: (
    modelId: string,
    settings: ProviderSettings,
    env?: ProviderEnv,
  ) => LanguageModel;
}

function storedApiKey(
  settings: ProviderSettings,
  providerName: string,
): string {
  return settings[providerName]?.apiKey ?? "";
}

function storedBaseUrl(
  settings: ProviderSettings,
  providerName: string,
  fallback: string,
): string {
  return (settings[providerName]?.baseUrl ?? fallback).replace(/\/+$/, "");
}

const OPENAI_COMPATIBLE_PROVIDER = "openai-compatible";
const OPENAI_COMPATIBLE_NO_KEY = "not-required";

const fetchWithoutAuthorization: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  headers.delete("authorization");
  return fetch(input, { ...init, headers });
};


export function normalizeOpenAiCompatibleBaseUrl(value: string): string {
  const normalized = value.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error(
      "OpenAI-compatible Base URL must be an absolute HTTP(S) API root ending in /v1",
    );
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    normalized.includes("?") ||
    normalized.includes("#") ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith("/v1")
  ) {
    throw new Error(
      "OpenAI-compatible Base URL must be an absolute HTTP(S) API root ending in /v1",
    );
  }
  return normalized;
}

function openAiCompatibleBaseUrl(settings: ProviderSettings): string {
  const value = settings[OPENAI_COMPATIBLE_PROVIDER]?.baseUrl;
  if (!value) {
    throw new Error(
      "openai-compatible requires a Base URL ending in /v1",
    );
  }
  return normalizeOpenAiCompatibleBaseUrl(value);
}






interface CfAiModel {
  name: string;
  description?: string;
  task?: { name?: string };
  tags?: string[];
}

async function fetchAllWorkersAiModels(
  accountId: string,
  apiToken: string,
): Promise<CfAiModel[]> {
  const cf = new Cloudflare({ apiToken });
  const collected: CfAiModel[] = [];


  for await (const item of cf.ai.models.list({
    account_id: accountId,
    per_page: 200,
  })) {
    collected.push(item as CfAiModel);
  }
  return collected.filter((m) => isChatCapableModel(m));
}

function isChatCapableModel(m: CfAiModel): boolean {
  const taskName = m.task?.name?.toLowerCase() ?? "";
  if (taskName.includes("text generation")) return true;




  const lowerName = m.name.toLowerCase();
  const blocked =
    lowerName.includes("text-embedding") ||
    lowerName.includes("embedding") ||
    lowerName.includes("whisper") ||
    lowerName.includes("flux") ||
    lowerName.includes("stable-diffusion") ||
    lowerName.includes("dreamshaper") ||
    lowerName.includes("melotts") ||
    lowerName.includes("resnet");
  if (blocked) return false;
  return !taskName;
}




const WORKERS_AI_FALLBACK: ProviderModel[] = [
  {
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    name: "Llama 3.3 70B (fp8-fast)",
  },
  { id: "@cf/meta/llama-3.1-70b-instruct", name: "Llama 3.1 70B" },
  { id: "@cf/meta/llama-3.1-8b-instruct-fp8", name: "Llama 3.1 8B (fp8)" },
  { id: "@cf/qwen/qwen2.5-coder-32b-instruct", name: "Qwen 2.5 Coder 32B" },
  {
    id: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
    name: "DeepSeek R1 Distill Qwen 32B",
  },
  { id: "@cf/google/gemma-3-12b-it", name: "Gemma 3 12B" },
  {
    id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    name: "Mistral Small 3.1 24B",
  },
  { id: "@cf/moonshotai/kimi-k2.5", name: "Kimi K2.5" },
];

const ANTHROPIC_FALLBACK: ProviderModel[] = [
  { id: "claude-3-5-sonnet-latest", name: "Claude 3.5 Sonnet" },
  { id: "claude-3-5-haiku-latest", name: "Claude 3.5 Haiku" },
  { id: "claude-3-opus-latest", name: "Claude 3 Opus" },
];

const providers: ProviderDef[] = [
  {
    name: "ollama",
    label: "Ollama",
    auth: "base-url",
    listModels: async (settings) => {
      const baseUrl = storedBaseUrl(
        settings,
        "ollama",
        "http://localhost:11434",
      );
      const res = await fetch(`${baseUrl}/api/tags`);
      if (!res.ok) throw new Error(`Ollama error: ${res.status}`);
      const data = (await res.json()) as { models?: { name: string }[] };
      return (data.models ?? []).map((m) => ({ id: m.name, name: m.name }));
    },
    resolveModel: (modelId, settings) => {
      const baseUrl = storedBaseUrl(
        settings,
        "ollama",
        "http://localhost:11434",
      );




      return createOpenAI({
        baseURL: `${baseUrl}/v1`,
        apiKey: "ollama",
      }).chat(modelId);
    },
  },
  {
    name: "claude",
    label: "Claude (Anthropic)",
    auth: "api-key",
    keyLabel: "Anthropic API Key",
    keyPlaceholder: "sk-ant-...",
    listModels: async (settings) => {
      const apiKey = storedApiKey(settings, "claude");
      if (!apiKey) return ANTHROPIC_FALLBACK;
      try {
        const res = await fetch("https://api.anthropic.com/v1/models", {
          headers: {
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
        });
        if (!res.ok) throw new Error(`Anthropic error: ${res.status}`);
        const data = (await res.json()) as {
          data?: { id: string; display_name?: string }[];
        };
        const models = (data.data ?? []).map((m) => ({
          id: m.id,
          name: m.display_name ?? m.id,
        }));
        return models.length > 0 ? models : ANTHROPIC_FALLBACK;
      } catch {
        return ANTHROPIC_FALLBACK;
      }
    },
    resolveModel: (modelId, settings) => {
      return createAnthropic({ apiKey: storedApiKey(settings, "claude") })(
        modelId,
      );
    },
  },
  {
    name: "openai",
    label: "OpenAI",
    auth: "api-key",
    keyLabel: "OpenAI API Key",
    keyPlaceholder: "sk-...",
    listModels: async (settings) => {
      const apiKey = storedApiKey(settings, "openai");
      if (!apiKey) return [];
      const res = await fetch("https://api.openai.com/v1/models", {
        headers: { authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) throw new Error(`OpenAI error: ${res.status}`);
      const data = (await res.json()) as { data?: { id: string }[] };
      return (data.data ?? [])
        .filter((m) => m.id.startsWith("gpt-") || m.id.startsWith("o"))
        .map((m) => ({ id: m.id, name: m.id }));
    },
    resolveModel: (modelId, settings) => {



      return createOpenAI({ apiKey: storedApiKey(settings, "openai") }).chat(
        modelId,
      );
    },
  },
  {
    name: OPENAI_COMPATIBLE_PROVIDER,
    label: "OpenAI-compatible",
    auth: "api-key-base-url",
    keyLabel: "API Key (optional)",
    keyPlaceholder: "sk-...",
    listModels: async (settings) => {
      const baseUrl = openAiCompatibleBaseUrl(settings);
      const apiKey = storedApiKey(settings, OPENAI_COMPATIBLE_PROVIDER);
      const headers: Record<string, string> = {
        accept: "application/json",
      };
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;

      const res = await fetch(`${baseUrl}/models`, { headers });
      if (!res.ok) {
        throw new Error(`OpenAI-compatible error: ${res.status}`);
      }
      const data = (await res.json()) as {
        data?: { id?: unknown; name?: unknown; display_name?: unknown }[];
      };
      return (data.data ?? []).flatMap((model) => {
        if (typeof model.id !== "string" || model.id.length === 0) return [];
        const displayName =
          typeof model.display_name === "string"
            ? model.display_name
            : typeof model.name === "string"
              ? model.name
              : model.id;
        return [{ id: model.id, name: displayName }];
      });
    },
    resolveModel: (modelId, settings) => {
      const apiKey = storedApiKey(settings, OPENAI_COMPATIBLE_PROVIDER);




      return createOpenAI({
        name: OPENAI_COMPATIBLE_PROVIDER,
        baseURL: openAiCompatibleBaseUrl(settings),
        apiKey: apiKey || OPENAI_COMPATIBLE_NO_KEY,
        ...(apiKey ? {} : { fetch: fetchWithoutAuthorization }),
      }).chat(modelId);
    },
  },
  {
    name: "openrouter",
    label: "OpenRouter",
    auth: "api-key",
    keyLabel: "OpenRouter API Key",
    keyPlaceholder: "sk-or-...",
    listModels: async (settings) => {
      const apiKey = storedApiKey(settings, "openrouter");
      const headers: Record<string, string> = {};
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      const res = await fetch("https://openrouter.ai/api/v1/models", {
        headers,
      });
      if (!res.ok) throw new Error(`OpenRouter error: ${res.status}`);
      const data = (await res.json()) as {
        data?: { id: string; name?: string }[];
      };
      return (data.data ?? []).map((m) => ({ id: m.id, name: m.name ?? m.id }));
    },
    resolveModel: (modelId, settings) => {
      return createOpenRouter({
        apiKey: storedApiKey(settings, "openrouter"),




      })(modelId, { usage: { include: true } });
    },
  },
  {
    name: "workers-ai",
    label: "Workers AI (Cloudflare)",
    auth: "managed",
    requiredBindings: ["AI"],
    listModels: async (_settings, env) => {



      if (!env?.CLOUDFLARE_ACCOUNT_ID || !env?.CF_API_TOKEN) {
        return WORKERS_AI_FALLBACK;
      }
      try {
        const all = await fetchAllWorkersAiModels(
          env.CLOUDFLARE_ACCOUNT_ID,
          env.CF_API_TOKEN,
        );
        const models = all.map((m) => ({
          id: m.name,





          name: m.name.replace(/^@(cf|hf)\//, ""),
        }));
        return models.length > 0 ? models : WORKERS_AI_FALLBACK;
      } catch {
        return WORKERS_AI_FALLBACK;
      }
    },
    resolveModel: (modelId, _settings, env) => {
      if (!env?.AI) {
        throw new Error("workers-ai requires the AI binding");
      }


      return createWorkersAI({ binding: env.AI }).chat(modelId as any);
    },
  },
];

const providerMap = new Map<string, ProviderDef>(
  providers.map((p) => [p.name, p]),
);

function isConfigured(
  p: ProviderDef,
  settings: ProviderSettings,
  env?: ProviderEnv,
): boolean {
  if (p.auth === "managed") {
    if (!env || !p.requiredBindings) return false;
    return p.requiredBindings.every(
      (key) => !!(env as Record<string, unknown>)[key],
    );
  }
  const s = settings[p.name];
  if (p.auth === "base-url") {
    if (!s?.baseUrl) return false;
    try {
      const url = new URL(s.baseUrl);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }
  if (p.auth === "api-key-base-url") {
    if (!s?.baseUrl) return false;
    try {
      normalizeOpenAiCompatibleBaseUrl(s.baseUrl);
      return true;
    } catch {
      return false;
    }
  }
  if (p.auth === "api-key") return !!s?.apiKey;
  return false;
}












const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const modelCache = new Map<
  string,
  { models: ProviderModel[]; expiresAt: number }
>();

function modelCacheKey(
  providerName: string,
  settings: ProviderSettings,
): string {
  const s = settings[providerName] ?? {};
  return `${providerName}|${s.apiKey ?? ""}|${s.baseUrl ?? ""}`;
}


export function invalidateModelCache(providerName: string): void {
  const prefix = `${providerName}|`;
  for (const key of modelCache.keys()) {
    if (key.startsWith(prefix)) modelCache.delete(key);
  }
}

export async function listModels(
  providerName: string,
  env?: ProviderEnv,
): Promise<ProviderModel[]> {
  const { provider, settings } = requireServerProvider(env);
  if (provider.name !== providerName) {
    throw new Error("AI provider and model are controlled by AI_PROVIDER");
  }
  assertProviderConfigured(provider, settings, env);

  const key = modelCacheKey(providerName, settings);
  const cached = modelCache.get(key);
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.models;

  const raw = await provider.listModels(settings, env);





  const models = Array.from(
    new Map(raw.map((m) => [m.id, m])).values(),
  );
  modelCache.set(key, { models, expiresAt: now + MODEL_CACHE_TTL_MS });
  return models;
}


interface AiProviderEnvDefault {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
}

function readAiProviderEnv(env: unknown): AiProviderEnvDefault | null {
  const raw = (env as Record<string, unknown> | null | undefined)?.AI_PROVIDER;
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  return parseAiProviderEnv(raw);
}

function parseAiProviderEnv(raw: string): AiProviderEnvDefault | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as { provider?: unknown }).provider !== "string" ||
    typeof (parsed as { model?: unknown }).model !== "string"
  ) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const provider = (obj.provider as string).trim();
  const model = (obj.model as string).trim();
  if (!provider || !model) return null;
  return {
    provider,
    model,
    apiKey:
      typeof obj.apiKey === "string" && obj.apiKey.trim().length > 0
        ? obj.apiKey.trim()
        : undefined,
    baseUrl:
      typeof obj.baseUrl === "string" && obj.baseUrl.trim().length > 0
        ? obj.baseUrl.trim()
        : undefined,
  };
}

function providerSettingsFromEnv(
  binding: AiProviderEnvDefault,
): ProviderSettings {
  return {
    [binding.provider]: {
      ...(binding.apiKey ? { apiKey: binding.apiKey } : {}),
      ...(binding.baseUrl ? { baseUrl: binding.baseUrl } : {}),
    },
  };
}

function assertProviderConfigured(
  provider: ProviderDef,
  settings: ProviderSettings,
  env?: ProviderEnv,
): void {
  if (!isConfigured(provider, settings, env)) {
    throw new Error(
      `AI_PROVIDER is missing required server configuration for ${provider.name}`,
    );
  }
}

function requireServerProvider(env: unknown): {
  binding: AiProviderEnvDefault;
  provider: ProviderDef;
  settings: ProviderSettings;
} {
  const binding = readAiProviderEnv(env);
  if (!binding) {
    throw new Error("AI_PROVIDER is not configured on the server");
  }
  const provider = providerMap.get(binding.provider);
  if (!provider) {
    throw new Error(`Unknown AI_PROVIDER provider: ${binding.provider}`);
  }
  return {
    binding,
    provider,
    settings: providerSettingsFromEnv(binding),
  };
}


export function readAiProviderDefault(
  env: unknown,
): { provider: string; model: string } | null {
  const parsed = readAiProviderEnv(env);
  if (!parsed) return null;
  const provider = providerMap.get(parsed.provider);
  if (!provider) return null;
  const settings = providerSettingsFromEnv(parsed);
  if (!isConfigured(provider, settings, env as ProviderEnv | undefined)) {
    return null;
  }
  return { provider: parsed.provider, model: parsed.model };
}


export function applyServerProviderProjection<
  T extends {
    botConfig: {
      provider?: string;
      model?: string;
      ollamaBaseUrl?: string;
    } | null;
  } | null | undefined,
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


export function requireDispatchBinding(env: unknown):
  | { ok: true; provider: string; model: string }
  | {
      ok: false;
      status: typeof PROVIDER_NOT_CONFIGURED_HTTP.status;
      body: typeof PROVIDER_NOT_CONFIGURED_HTTP.body;
    } {
  const binding = readAiProviderDefault(env);
  if (binding) return { ok: true, ...binding };
  return { ok: false, ...PROVIDER_NOT_CONFIGURED_HTTP };
}


export function serverConfiguredModel(env: Env): LanguageModel {
  const { binding, provider, settings } = requireServerProvider(env);
  assertProviderConfigured(provider, settings, env);
  return provider.resolveModel(binding.model, settings, env);
}
