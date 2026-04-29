import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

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
    queryKey: ["providers"],
    queryFn: () => api.get<ProviderInfo[]>("/ai/providers"),
  });
}

export function useProviderModels(provider: string | null | undefined) {
  return useQuery({
    queryKey: ["providers", provider, "models"],
    queryFn: () => api.get<ProviderModel[]>(`/ai/providers/${provider}/models`),
    enabled: !!provider,
  });
}

export interface MaskedProviderSetting {
  configured: boolean;
  baseUrl?: string;
  maskedKey?: string;
}

export function useProviderSettings() {
  return useQuery({
    queryKey: ["provider-settings"],
    queryFn: () => api.get<Record<string, MaskedProviderSetting>>("/ai/provider-settings"),
  });
}

export function useSetProviderSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      provider,
      apiKey,
      baseUrl,
    }: {
      provider: string;
      apiKey?: string;
      baseUrl?: string;
    }) =>
      api.put<{ ok: boolean; modelCount?: number; error?: string }>(
        `/ai/provider-settings/${provider}`,
        { apiKey, baseUrl },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["provider-settings"] });
      qc.invalidateQueries({ queryKey: ["providers"] });
    },
  });
}
