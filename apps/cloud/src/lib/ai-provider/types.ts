import { TaskEnergyLevel } from "@liaoran/shared/schemas";
import { z } from "zod";

export const AiModeSchema = TaskEnergyLevel;
export type AiMode = z.infer<typeof AiModeSchema>;
export const DEFAULT_AI_MODE = "low" satisfies AiMode;

export function normalizeAiMode(mode: unknown): AiMode {
  return AiModeSchema.safeParse(mode).data ?? DEFAULT_AI_MODE;
}

export const AiProviderSchema = z.enum(["cloudflare", "openrouter", "custom"]);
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
