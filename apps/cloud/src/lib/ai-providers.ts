/**
 * AI provider registry — cloud-side port of
 * apps/server/src/ai/providers/index.ts.
 *
 * Cloud keeps the same pi-ai model resolution and test-call path as
 * apps/server, but reads provider settings from the per-user D1 row
 * instead of the server's local settings file.
 */
import {
  getModel,
  getModels,
  type Api,
  type Model,
  type StreamOptions,
} from "@mariozechner/pi-ai";
import {
  readProviderSettings,
  type ProviderSettings,
} from "../services/provider-settings";

// OAuth providers (openai-codex, github-copilot) are not supported in
// cloud — Workers can't bind the localhost OAuth callback port, and
// chatgpt.com blocks workerd's TLS fingerprint. Both providers were
// removed from the registry along with the OAuth route handlers.

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

export type ProviderAuth = "api-key" | "oauth" | "base-url" | "managed" | "none";

/**
 * Subset of the worker Env that managed providers can read. Routes pass
 * `c.env` through; the registry only touches the named keys it declares
 * in `requiredEnv`.
 */
export interface ProviderEnv {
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
  /** pi-ai provider name for getModel/getModels. */
  piName?: string;
  auth: ProviderAuth;
  envVar?: string;
  /** Worker env keys that must be set for `auth: "managed"` providers. */
  requiredEnv?: (keyof ProviderEnv)[];
  keyLabel?: string;
  keyPlaceholder?: string;
  /** pi-ai provider modules to register before use. */
  imports?: string[];
  getOptions: (
    settings: ProviderSettings,
    db: Db,
    env?: ProviderEnv,
  ) => Promise<StreamOptions>;
  listModels: (
    settings: ProviderSettings,
    env?: ProviderEnv,
  ) => Promise<ProviderModel[]>;
  resolveModel: (
    modelId: string,
    settings: ProviderSettings,
    env?: ProviderEnv,
  ) => Promise<Model<Api>>;
}

const registered = new Set<string>();

async function ensureImported(modules: string[] = []): Promise<void> {
  for (const mod of modules) {
    if (registered.has(mod)) continue;
    registered.add(mod);
    await import(mod).catch(() => {});
  }
}

function piModels(piProvider: string): ProviderModel[] {
  const models = (getModels as (p: string) => Model<Api>[])(piProvider);
  if (!models) return [];
  return Array.from(models.values()).map((m) => ({ id: m.id, name: m.name }));
}

function piModel(piProvider: string, modelId: string): Model<Api> {
  const model = (getModel as (
    p: string,
    m: string,
  ) => Model<Api> | undefined)(piProvider, modelId);
  if (!model) throw new Error(`Model not found: ${piProvider}/${modelId}`);
  return model;
}

function storedApiKey(
  settings: ProviderSettings,
  providerName: string,
): StreamOptions {
  const key = settings[providerName]?.apiKey;
  return key ? { apiKey: key } : {};
}

function storedBaseUrl(
  settings: ProviderSettings,
  providerName: string,
  fallback: string,
): string {
  return (settings[providerName]?.baseUrl ?? fallback).replace(/\/$/, "");
}

async function listPiModels(
  piName: string,
  imports?: string[],
): Promise<ProviderModel[]> {
  await ensureImported(imports);
  return piModels(piName);
}

async function resolvePiModel(
  piName: string,
  modelId: string,
  imports?: string[],
): Promise<Model<Api>> {
  await ensureImported(imports);
  return piModel(piName, modelId);
}

const providers: ProviderDef[] = [
  {
    name: "ollama",
    label: "Ollama",
    auth: "base-url",
    imports: ["@mariozechner/pi-ai/openai-completions"],
    getOptions: async () => ({ apiKey: "ollama" }),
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
      await ensureImported(["@mariozechner/pi-ai/openai-completions"]);
      const baseUrl = storedBaseUrl(
        settings,
        "ollama",
        "http://localhost:11434",
      );
      return {
        id: modelId,
        name: modelId,
        api: "openai-completions" as const,
        provider: "ollama",
        baseUrl: `${baseUrl}/v1`,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128_000,
        maxTokens: 4096,
      };
    },
  },
  {
    name: "claude",
    label: "Claude (Anthropic)",
    piName: "anthropic",
    auth: "api-key",
    envVar: "ANTHROPIC_API_KEY",
    keyLabel: "Anthropic API Key",
    keyPlaceholder: "sk-ant-...",
    imports: ["@mariozechner/pi-ai/anthropic"],
    getOptions: async (settings) => storedApiKey(settings, "claude"),
    listModels: async () =>
      listPiModels("anthropic", ["@mariozechner/pi-ai/anthropic"]),
    resolveModel: async (modelId) =>
      resolvePiModel(
        "anthropic",
        modelId,
        ["@mariozechner/pi-ai/anthropic"],
      ),
  },
  {
    name: "openai",
    label: "OpenAI",
    piName: "openai",
    auth: "api-key",
    envVar: "OPENAI_API_KEY",
    keyLabel: "OpenAI API Key",
    keyPlaceholder: "sk-...",
    imports: ["@mariozechner/pi-ai/openai-responses"],
    getOptions: async (settings) => storedApiKey(settings, "openai"),
    listModels: async () =>
      listPiModels("openai", ["@mariozechner/pi-ai/openai-responses"]),
    resolveModel: async (modelId) =>
      resolvePiModel(
        "openai",
        modelId,
        ["@mariozechner/pi-ai/openai-responses"],
      ),
  },
  {
    name: "openrouter",
    label: "OpenRouter",
    piName: "openrouter",
    auth: "api-key",
    envVar: "OPENROUTER_API_KEY",
    keyLabel: "OpenRouter API Key",
    keyPlaceholder: "sk-or-...",
    imports: ["@mariozechner/pi-ai/openai-completions"],
    getOptions: async (settings) => storedApiKey(settings, "openrouter"),
    listModels: async () =>
      listPiModels("openrouter", ["@mariozechner/pi-ai/openai-completions"]),
    resolveModel: async (modelId) =>
      resolvePiModel(
        "openrouter",
        modelId,
        ["@mariozechner/pi-ai/openai-completions"],
      ),
  },
  // openai-codex + github-copilot intentionally omitted: see header note.
  {
    name: "workers-ai",
    label: "Workers AI (Cloudflare)",
    auth: "managed",
    requiredEnv: ["CF_ACCOUNT_ID", "CF_API_TOKEN"],
    imports: ["@mariozechner/pi-ai/openai-completions"],
    getOptions: async (_settings, _db, env) => ({
      apiKey: env?.CF_API_TOKEN ?? "",
    }),
    // Static catalog — the OpenAI-compat endpoint doesn't expose a list.
    // Update as Cloudflare adds models. Free-tier eligible models are
    // marked in their docs (https://developers.cloudflare.com/workers-ai/models/).
    listModels: async () => [
      {
        id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        name: "Llama 3.3 70B (fp8-fast)",
      },
      { id: "@cf/meta/llama-3.1-70b-instruct", name: "Llama 3.1 70B" },
      {
        id: "@cf/meta/llama-3.1-8b-instruct-fp8",
        name: "Llama 3.1 8B (fp8)",
      },
      {
        id: "@cf/qwen/qwen2.5-coder-32b-instruct",
        name: "Qwen 2.5 Coder 32B",
      },
      {
        id: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
        name: "DeepSeek R1 Distill Qwen 32B",
      },
      { id: "@cf/google/gemma-3-12b-it", name: "Gemma 3 12B" },
      {
        id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
        name: "Mistral Small 3.1 24B",
      },
    ],
    resolveModel: async (modelId, _settings, env) => {
      if (!env?.CF_ACCOUNT_ID) {
        throw new Error(
          "workers-ai requires CF_ACCOUNT_ID env var on the worker",
        );
      }
      await ensureImported(["@mariozechner/pi-ai/openai-completions"]);
      return {
        id: modelId,
        name: modelId,
        api: "openai-completions" as const,
        provider: "workers-ai" as never,
        baseUrl: `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/v1`,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128_000,
        maxTokens: 4096,
      };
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
  _db: Db,
  env?: ProviderEnv,
): Promise<boolean> {
  if (p.auth === "managed") {
    if (!env || !p.requiredEnv) return false;
    return p.requiredEnv.every(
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
      configured: await isConfigured(p, settings, db, env),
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
): Promise<Model<Api>> {
  const provider = providerMap.get(providerName);
  if (!provider) throw new Error(`Unknown provider: ${providerName}`);
  const settings = await readProviderSettings(db);
  return provider.resolveModel(modelId, settings, env);
}

export async function getProviderOptions(
  providerName: string,
  db: Db,
  env?: ProviderEnv,
): Promise<StreamOptions> {
  const provider = providerMap.get(providerName);
  if (!provider) throw new Error(`Unknown provider: ${providerName}`);
  const settings = await readProviderSettings(db);
  return provider.getOptions(settings, db, env);
}
