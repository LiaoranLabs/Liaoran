import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";

export interface ProviderInfo {
  name: string;
  label: string;
  configured: boolean;
  auth: "api-key" | "oauth" | "base-url" | "none";
  keyLabel?: string;
  keyPlaceholder?: string;
}

export interface ProviderModel {
  id: string;
  name: string;
}

export function useProviders() {
  return useQuery({
    queryKey: ["ai-providers"],
    queryFn: () => api.get<ProviderInfo[]>("/ai/providers"),
  });
}

export interface AiProviderDefault {
  provider: string;
  model: string;
}

// Public view of the deploy's AI_PROVIDER env. null when unset — the
// agent form falls back to surfacing the per-agent picker in that case.
export function useAiProviderDefault() {
  return useQuery({
    queryKey: ["ai-provider-default"],
    queryFn: () => api.get<AiProviderDefault | null>("/ai/provider-default"),
  });
}

export function useProviderModels(provider: string | null | undefined) {
  return useQuery({
    queryKey: ["ai-providers", provider, "models"],
    queryFn: () => api.get<ProviderModel[]>(`/ai/providers/${provider}/models`),
    enabled: !!provider,
  });
}
