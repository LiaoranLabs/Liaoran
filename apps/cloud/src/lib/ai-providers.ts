/**
 * AI provider registry — AI SDK v6 + Think.
 *
 * Each provider exposes:
 *   - listModels(settings, env): catalog for the Settings UI
 *   - resolveModel(modelId, settings, env): a `LanguageModel` instance
 *     ready to hand to `streamText` / `generateText` / a Think hook
 *
 * Provider settings (apiKey, baseUrl) live in the per-user D1
 * `provider_settings` row. Workers AI is a managed binding — no API key,
 * the `AI` binding does the auth — so it's always configured in deploys
 * that wire the binding.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { LanguageModel } from "ai";
import { createWorkersAI } from "workers-ai-provider";
import {
  readProviderSettings,
  type ProviderSettings,
} from "../services/provider-settings";

// biome-ignore lint/suspicious/noExplicitAny: per-user drizzle client
type Db = any;

export type ProviderAuth = "api-key" | "base-url" | "managed";

/**
 * Subset of the worker Env that managed providers can read. Routes pass
 * `c.env` through; the registry only touches the named bindings it
 * declares in `requiredBindings`. Workers AI uses the AI binding for
 * inference and the Cloudflare REST API for the model catalog when an
 * account-level token is configured (no token → static fallback).
 */
export interface ProviderEnv {
  AI?: Ai;
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
}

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
  ) => Promise<LanguageModel>;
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
  return (settings[providerName]?.baseUrl ?? fallback).replace(/\/$/, "");
}

// Walks every page of /accounts/:id/ai/models/search and returns chat-
// capable text-generation entries. The previous implementation pinned
// `task=Text Generation` and `hide_experimental=true`, which silently
// dropped any model the catalog tagged differently or marked as
// preview. Filter client-side instead so newly-launched models surface
// without code changes.
interface CfAiModel {
  name: string;
  description?: string;
  task?: { name?: string };
  tags?: string[];
  experimental?: boolean;
}

async function fetchAllWorkersAiModels(
  accountId: string,
  apiToken: string,
): Promise<CfAiModel[]> {
  const collected: CfAiModel[] = [];
  // Generous per-page so the fast path is one request; we still walk
  // pagination if the catalog grows past it.
  const perPage = 200;
  let page = 1;
  // Hard ceiling so a misbehaving response can't loop forever.
  while (page < 20) {
    const url = new URL(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/models/search`,
    );
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", String(perPage));
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${apiToken}` },
    });
    if (!res.ok) throw new Error(`Workers AI error: ${res.status}`);
    const data = (await res.json()) as {
      result?: CfAiModel[];
      result_info?: { total_pages?: number };
    };
    const items = data.result ?? [];
    collected.push(...items);
    const totalPages = data.result_info?.total_pages ?? 1;
    if (page >= totalPages || items.length === 0) break;
    page += 1;
  }
  // Keep only chat-capable text generators. Some entries carry a
  // `Text Generation` task on their model row; others surface it via
  // tags. Excluding non-chat tasks (image, embeddings, ASR) keeps the
  // dropdown usable as an agent model picker.
  return collected.filter((m) => isChatCapableModel(m));
}

function isChatCapableModel(m: CfAiModel): boolean {
  const taskName = m.task?.name?.toLowerCase() ?? "";
  if (taskName.includes("text generation")) return true;
  // Some catalog entries don't expose a normalized task name, so fall
  // back to tags + name heuristics. Anything explicitly tagged as
  // image, embedding, audio, or summarization should stay out.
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
  // No task and not in the blocklist — assume chat-capable. Worst case
  // the user picks one and gets an error from the inference call.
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
    resolveModel: async (modelId, settings) => {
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
    resolveModel: async (modelId, settings) => {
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
    resolveModel: async (modelId, settings) => {
      // Default to chat-completions for portability. To use the
      // Responses API (with reasoning content + tool-call store),
      // swap `.chat()` for `.responses()` on this provider only.
      return createOpenAI({ apiKey: storedApiKey(settings, "openai") }).chat(
        modelId,
      );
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
    resolveModel: async (modelId, settings) => {
      return createOpenRouter({
        apiKey: storedApiKey(settings, "openrouter"),
      })(modelId);
    },
  },
  {
    name: "workers-ai",
    label: "Workers AI (Cloudflare)",
    auth: "managed",
    requiredBindings: ["AI"],
    listModels: async (_settings, env) => {
      // The AI binding doesn't expose a catalog endpoint, so the live
      // listing goes through Cloudflare's REST API. Requires
      // CF_ACCOUNT_ID + CF_API_TOKEN; in dev neither is set and we
      // fall back to the curated list.
      if (!env?.CF_ACCOUNT_ID || !env?.CF_API_TOKEN) {
        return WORKERS_AI_FALLBACK;
      }
      try {
        const all = await fetchAllWorkersAiModels(
          env.CF_ACCOUNT_ID,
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
    resolveModel: async (modelId, _settings, env) => {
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

export function getProvider(name: string): ProviderDef | undefined {
  return providerMap.get(name);
}

export function getAllProviders(): ProviderDef[] {
  return providers;
}

async function isConfigured(
  p: ProviderDef,
  settings: ProviderSettings,
  env?: ProviderEnv,
): Promise<boolean> {
  if (p.auth === "managed") {
    if (!env || !p.requiredBindings) return false;
    return p.requiredBindings.every(
      (key) => !!(env as Record<string, unknown>)[key],
    );
  }
  const s = settings[p.name];
  if (p.auth === "base-url") return !!s?.baseUrl;
  if (p.auth === "api-key") return !!s?.apiKey;
  return false;
}

export async function listProviders(
  db: Db,
  env?: ProviderEnv,
): Promise<ProviderInfo[]> {
  const settings = await readProviderSettings(db);
  return Promise.all(
    providers.map(async (p) => ({
      name: p.name,
      label: p.label,
      configured: await isConfigured(p, settings, env),
      auth: p.auth,
      keyLabel: p.keyLabel,
      keyPlaceholder: p.keyPlaceholder,
    })),
  );
}

// In-memory model-list cache. Workers reuse isolates across many
// requests, so this absorbs the bursty model-dropdown traffic without
// any persistent storage. TTL is short enough that a freshly-published
// upstream model lands within minutes; cache key includes the api key
// / base url so swapping creds switches catalogs cleanly. Cold isolate
// pays one upstream call; everything else within the TTL is free.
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

/** Drop cached model lists for a provider — call when its settings change. */
export function invalidateModelCache(providerName: string): void {
  const prefix = `${providerName}|`;
  for (const key of modelCache.keys()) {
    if (key.startsWith(prefix)) modelCache.delete(key);
  }
}

export async function listModels(
  providerName: string,
  db: Db,
  env?: ProviderEnv,
): Promise<ProviderModel[]> {
  const provider = providerMap.get(providerName);
  if (!provider) throw new Error(`Unknown provider: ${providerName}`);
  const settings = await readProviderSettings(db);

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

export async function resolveModel(
  providerName: string,
  modelId: string,
  db: Db,
  env?: ProviderEnv,
): Promise<LanguageModel> {
  const provider = providerMap.get(providerName);
  if (!provider) throw new Error(`Unknown provider: ${providerName}`);
  const settings = await readProviderSettings(db);
  return provider.resolveModel(modelId, settings, env);
}
