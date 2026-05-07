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
 * declares in `requiredBindings`.
 */
export interface ProviderEnv {
  AI?: Ai;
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

// Static catalog used where the upstream API doesn't expose a /models
// listing or where we want to curate the surface.
const WORKERS_AI_MODELS: ProviderModel[] = [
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

const ANTHROPIC_MODELS: ProviderModel[] = [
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
    listModels: async () => ANTHROPIC_MODELS,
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
    listModels: async () => WORKERS_AI_MODELS,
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

export async function listModels(
  providerName: string,
  db: Db,
  env?: ProviderEnv,
): Promise<ProviderModel[]> {
  const provider = providerMap.get(providerName);
  if (!provider) throw new Error(`Unknown provider: ${providerName}`);
  const settings = await readProviderSettings(db);
  return provider.listModels(settings, env);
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
