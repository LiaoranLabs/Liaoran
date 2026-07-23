/**
 * AI provider registry — AI SDK v6 + Think.
 *
 * Each provider exposes internally:
 *   - listModels(settings, env): catalog for the server-selected provider
 *   - resolveModel(modelId, settings, env): a `LanguageModel` instance
 *     ready to hand to `streamText` / `generateText` / a Think hook
 *
 * AI_PROVIDER is the sole authority for provider, model, apiKey and baseUrl.
 * UserData provider_settings rows are intentionally never read here. Workers
 * AI is the one managed-auth exception: AI_PROVIDER still selects its
 * provider/model tuple while the Worker AI binding supplies credentials.
 */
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

/**
 * Subset of the worker Env that managed providers can read. Routes pass
 * `c.env` through; the registry only touches the named bindings it
 * declares in `requiredBindings`. Workers AI uses the AI binding for
 * inference and the Cloudflare REST API for the model catalog when an
 * account-level token is configured (no token → static fallback).
 */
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
  /** Worker bindings that must be set for `auth: "managed"` providers. */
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

/**
 * OpenAI-compatible endpoints are configured as an API root, not as a
 * service origin. Keeping `/v1` in the stored value makes `/models` and
 * `/chat/completions` resolve the same way for hosted and local servers.
 */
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

// Walks Cloudflare's Workers AI catalog via the official SDK (handles
// pagination natively via PagePromise) and keeps chat-capable entries.
// Filtering client-side lets newly-launched models surface without
// chasing CF's task-name taxonomy — anything not obviously embedding /
// image / audio / classification stays in.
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
  // SDK iterator paginates transparently — one for-await loop covers
  // every page. per_page: 200 makes the fast path a single request.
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
  // Some catalog entries don't expose a normalized task name, so fall
  // back to a name-based blocklist for non-chat families. Anything not
  // in the blocklist is assumed chat-capable; worst case the inference
  // call errors and the user picks something else.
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

// Static fallback used when a live model listing fails or isn't
// configured. Every live-sourced provider falls back to its curated
// list rather than surfacing a network error to the UI.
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
      // Ollama exposes an OpenAI-compatible chat-completions surface.
      // `.chat()` keeps the SDK on /v1/chat/completions; calling the
      // provider as a function defaults to the Responses API, which
      // emits `item_reference` items the Ollama shim can't parse.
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
      // Default to chat-completions for portability. To use the
      // Responses API (with reasoning content + tool-call store),
      // swap `.chat()` for `.responses()` on this provider only.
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
      // @ai-sdk/openai requires a key when it builds request headers.
      // A non-secret sentinel prevents OPENAI_API_KEY from leaking to a
      // custom host; the fetch wrapper removes its Authorization header so
      // no-auth local servers do not receive a fake credential either.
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
        // Usage accounting puts the actual charge on every response
        // (providerMetadata.openrouter.usage.cost) — without it,
        // readActualAiCost finds nothing and billing silently falls
        // back to the flat per-token estimate.
      })(modelId, { usage: { include: true } });
    },
  },
  {
    name: "workers-ai",
    label: "Workers AI (Cloudflare)",
    auth: "managed",
    requiredBindings: ["AI"],
    listModels: async (_settings, env) => {
      // The AI binding doesn't expose a catalog endpoint, so the live
      // listing goes through Cloudflare's REST API. Without an account
      // token we fall back to the curated list.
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
          // CF model names are namespaced "@cf/meta/..." or "@hf/...";
          // the description field is a long paragraph that splits
          // poorly (Llama 3.2 -> "The Llama 3"). The registry prefix
          // is uniform across the catalog and not useful in a dropdown,
          // so strip it and show vendor/variant.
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
      // workers-ai-provider's chat() returns a v6-compatible LanguageModel.
      // biome-ignore lint/suspicious/noExplicitAny: model id catalog is open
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

export function listProviders(env?: ProviderEnv): ProviderInfo[] {
  const binding = readAiProviderEnv(env);
  if (!binding) return [];
  const provider = providerMap.get(binding.provider);
  if (!provider) return [];
  const settings = providerSettingsFromEnv(binding);
  return [
    {
      name: provider.name,
      label: provider.label,
      configured: isConfigured(provider, settings, env),
      auth: provider.auth,
      keyLabel: provider.keyLabel,
      keyPlaceholder: provider.keyPlaceholder,
    },
  ];
}

// In-memory model-list cache. Workers reuse isolates across many
// requests, so this absorbs the bursty model-dropdown traffic without
// any persistent storage. TTL is short enough that a freshly-published
// upstream model lands within minutes; cache key includes the api key
// / base url so swapping creds switches catalogs cleanly. Cold isolate
// pays one upstream call; everything else within the TTL is free.
//
// ISOLATE-WIDE INVARIANT: keys are `provider|apiKey|baseUrl` — never
// userId, sessionId, or any request-scoped value. AI_PROVIDER is shared by
// the deployment, and a credential/base-url rotation naturally creates a new
// cache key. Never route request-scoped data through the cached value.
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

/**
 * Drop cached model lists for a provider. No production caller since
 * provider settings became deployment-static; retained for test isolation
 * of the module-level cache.
 */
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
  // Defensive dedupe by id — upstream catalogs (Cloudflare's
  // ai/models/search across task variants, OpenRouter alias rows, etc.)
  // can hand the same id back twice. React would then render two
  // <SelectItem key={m.id}/> with the same key and the user sees the
  // model listed twice.
  const models = Array.from(
    new Map(raw.map((m) => [m.id, m])).values(),
  );
  modelCache.set(key, { models, expiresAt: now + MODEL_CACHE_TTL_MS });
  return models;
}

/**
 * Server-enforced provider/model configuration. Set via the `AI_PROVIDER`
 * env (typically a
 * `wrangler secret put AI_PROVIDER` carrying a JSON string).
 *
 * Only `provider` and `model` are ever surfaced beyond this module.
 * `apiKey` and `baseUrl` stay private to catalog/model resolution and
 * never land in agent payloads, DO storage, or WS broadcasts.
 */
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

/**
 * Public, frontend-safe view of `AI_PROVIDER` — only provider+model,
 * never the credentials.
 */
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

/**
 * Project the server-enforced provider/model tuple into an agent response.
 * Historical per-agent bindings are always removed first; when AI_PROVIDER
 * is absent/invalid the response stays unbound instead of presenting stale
 * UserData as effective runtime configuration.
 */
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

/**
 * Dispatch gate shared by every route that starts AI work. AI_PROVIDER is the
 * sole authority — per-agent bindings (including historical botConfig rows)
 * are intentionally ignored — and a missing/unusable binding maps to one
 * canonical 503 (mirrors the billing-limit error-to-response pattern) so
 * status and wording cannot fork per route.
 */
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

/** Synchronous model for Think hooks that run outside beforeTurn. */
export function serverConfiguredModel(env: Env): LanguageModel {
  const { binding, provider, settings } = requireServerProvider(env);
  assertProviderConfigured(provider, settings, env);
  return provider.resolveModel(binding.model, settings, env);
}
