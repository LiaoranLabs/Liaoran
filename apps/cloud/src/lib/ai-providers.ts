/**
 * AI provider registry — cloud-side port of
 * apps/server/src/ai/providers/index.ts.
 *
 * Why static lists (mostly):
 * - apps/cloud's package.json does not depend on `@mariozechner/pi-ai`,
 *   and Workers can't run pi-ai's provider modules anyway (Node fs /
 *   process bindings). The model lists below ship the same shape pi-ai
 *   would return so apps/web's settings UI renders identically.
 * - ollama is the one exception: model availability is dynamic and a
 *   plain HTTP GET against the user-configured baseUrl is cheap, so we
 *   hit `${baseUrl}/api/tags` live.
 *
 * `db` is threaded in so listModels can resolve the per-user baseUrl
 * from `provider-settings`. listProviders is read-only metadata and
 * stays sync.
 */
import {
  readProviderSettings,
  type ProviderSettings,
} from "../services/provider-settings";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

export type ProviderAuth = "api-key" | "oauth" | "base-url" | "none";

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
  envVar?: string;
  keyLabel?: string;
  keyPlaceholder?: string;
  /** Static model list — used when pi-ai isn't available (always, in cloud). */
  staticModels?: ProviderModel[];
  /** Live model lookup. Receives the per-user provider settings blob. */
  listModels?: (settings: ProviderSettings) => Promise<ProviderModel[]>;
}

const ANTHROPIC_MODELS: ProviderModel[] = [
  { id: "claude-opus-4-5", name: "Claude Opus 4.5" },
  { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
  { id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
  { id: "claude-3-7-sonnet-latest", name: "Claude 3.7 Sonnet" },
  { id: "claude-3-5-haiku-latest", name: "Claude 3.5 Haiku" },
];

const OPENAI_MODELS: ProviderModel[] = [
  { id: "gpt-5", name: "GPT-5" },
  { id: "gpt-5-mini", name: "GPT-5 Mini" },
  { id: "gpt-4.1", name: "GPT-4.1" },
  { id: "gpt-4.1-mini", name: "GPT-4.1 Mini" },
  { id: "o4-mini", name: "o4-mini" },
];

// OpenRouter exposes hundreds; the static list below is just the
// curated set Liaoran's UI used to surface for quick selection. Users
// can type a custom id in the agent config form.
const OPENROUTER_MODELS: ProviderModel[] = [
  { id: "anthropic/claude-opus-4.5", name: "Claude Opus 4.5 (via OpenRouter)" },
  { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5 (via OpenRouter)" },
  { id: "openai/gpt-5", name: "GPT-5 (via OpenRouter)" },
  { id: "openai/gpt-5-mini", name: "GPT-5 Mini (via OpenRouter)" },
  { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro (via OpenRouter)" },
  { id: "qwen/qwen3-coder", name: "Qwen3 Coder (via OpenRouter)" },
];

const OPENAI_CODEX_MODELS: ProviderModel[] = [
  { id: "gpt-5-codex", name: "GPT-5 Codex" },
];

const GITHUB_COPILOT_MODELS: ProviderModel[] = [
  { id: "claude-sonnet-4.5", name: "Claude Sonnet 4.5 (via Copilot)" },
  { id: "gpt-5", name: "GPT-5 (via Copilot)" },
  { id: "gpt-4.1", name: "GPT-4.1 (via Copilot)" },
];

const PROVIDERS: ProviderDef[] = [
  {
    name: "ollama",
    label: "Ollama",
    auth: "base-url",
    listModels: async (settings) => {
      const baseUrl =
        settings.ollama?.baseUrl ?? "http://localhost:11434";
      const res = await fetch(`${baseUrl}/api/tags`);
      if (!res.ok) throw new Error(`Ollama error: ${res.status}`);
      const data = (await res.json()) as { models?: { name: string }[] };
      return (data.models ?? []).map((m) => ({ id: m.name, name: m.name }));
    },
  },
  {
    name: "claude",
    label: "Claude (Anthropic)",
    auth: "api-key",
    envVar: "ANTHROPIC_API_KEY",
    keyLabel: "Anthropic API Key",
    keyPlaceholder: "sk-ant-...",
    staticModels: ANTHROPIC_MODELS,
  },
  {
    name: "openai",
    label: "OpenAI",
    auth: "api-key",
    envVar: "OPENAI_API_KEY",
    keyLabel: "OpenAI API Key",
    keyPlaceholder: "sk-...",
    staticModels: OPENAI_MODELS,
  },
  {
    name: "openrouter",
    label: "OpenRouter",
    auth: "api-key",
    envVar: "OPENROUTER_API_KEY",
    keyLabel: "OpenRouter API Key",
    keyPlaceholder: "sk-or-...",
    staticModels: OPENROUTER_MODELS,
  },
  {
    name: "openai-codex",
    label: "OpenAI Codex",
    auth: "oauth",
    staticModels: OPENAI_CODEX_MODELS,
  },
  {
    name: "github-copilot",
    label: "GitHub Copilot",
    auth: "oauth",
    staticModels: GITHUB_COPILOT_MODELS,
  },
];

const providerMap = new Map<string, ProviderDef>(
  PROVIDERS.map((p) => [p.name, p]),
);

export function getProvider(name: string): ProviderDef | undefined {
  return providerMap.get(name);
}

export function getAllProviders(): ProviderDef[] {
  return PROVIDERS;
}

function isConfigured(p: ProviderDef, settings: ProviderSettings): boolean {
  const s = settings[p.name];
  if (p.auth === "base-url") return !!s?.baseUrl;
  if (p.auth === "api-key") return !!s?.apiKey;
  // OAuth providers can't be probed without per-user OAuth state, which
  // the cloud rebuild hasn't wired yet — report as not configured.
  return false;
}

export async function listProviders(db: Db): Promise<ProviderInfo[]> {
  const settings = await readProviderSettings(db);
  return PROVIDERS.map((p) => ({
    name: p.name,
    label: p.label,
    configured: isConfigured(p, settings),
    auth: p.auth,
    keyLabel: p.keyLabel,
    keyPlaceholder: p.keyPlaceholder,
  }));
}

export async function listModels(
  providerName: string,
  db: Db,
): Promise<ProviderModel[]> {
  const provider = providerMap.get(providerName);
  if (!provider) throw new Error(`Unknown provider: ${providerName}`);
  if (provider.listModels) {
    const settings = await readProviderSettings(db);
    return provider.listModels(settings);
  }
  return provider.staticModels ?? [];
}
