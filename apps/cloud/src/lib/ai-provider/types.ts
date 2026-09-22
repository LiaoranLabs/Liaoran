import { z } from "zod";

export const AiModeSchema = z.enum(["normal", "decision", "energy"]);
export type AiMode = z.infer<typeof AiModeSchema>;
export const AiProviderSchema = z.enum(["cloudflare", "openrouter"]);
export type AiProviderId = z.infer<typeof AiProviderSchema>;

export interface AiProviderEnvironment {
  AI_PROVIDER?: unknown;
}

/** Validated server configuration, passed per call and never stored in the registry. */
export interface AiBinding {
  provider: AiProviderId;
  model: string;
  apiKey: string;
  baseUrl: string;
}

export interface ProviderModel {
  id: string;
  name: string;
}

export interface DecisionInput {
  state: unknown;
  questions: Record<string, unknown>;
}
