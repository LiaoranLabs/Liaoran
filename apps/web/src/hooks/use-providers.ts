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
    queryKey: ["ai-providers"],
    queryFn: () => api.get<ProviderInfo[]>("/ai/providers"),
    staleTime: 5 * 60_000,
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
    queryFn: () =>
      api.get<AiProviderDefault | null>("/ai/provider-default"),
    staleTime: Infinity,
  });
}

export function useProviderModels(provider: string | null | undefined) {
  return useQuery({
    queryKey: ["ai-providers", provider, "models"],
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

export function useUpdateProviderSettings() {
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
      qc.invalidateQueries({ queryKey: ["ai-providers"] });
    },
  });
}

export function useDeleteProviderSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) =>
      api.delete<{ ok: boolean }>(`/ai/provider-settings/${provider}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["provider-settings"] });
      qc.invalidateQueries({ queryKey: ["ai-providers"] });
    },
  });
}

export function useTestModel() {
  return useMutation({
    mutationFn: ({ provider, model }: { provider: string; model: string }) =>
      api.post<{ ok: boolean; response?: string; error?: string }>("/ai/test-model", {
        provider,
        model,
      }),
  });
}

export interface OAuthStatus {
  configured: boolean;
  accountId?: string;
  loginError?: string;
}

export function useOAuthStatus(provider: string) {
  return useQuery({
    queryKey: ["oauth-status", provider],
    queryFn: () => api.get<OAuthStatus>(`/ai/oauth/${provider}/status`),
    enabled: !!provider,
  });
}

export function useOAuthLogin(provider: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{ url: string; userCode?: string }>(`/ai/oauth/${provider}/login`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["oauth-status", provider] }),
  });
}

export function useOAuthManualCode(provider: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      api.post<{ ok: boolean }>(`/ai/oauth/${provider}/manual-code`, { code }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["oauth-status", provider] }),
  });
}

export function useOAuthLogout(provider: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ ok: boolean }>(`/ai/oauth/${provider}/logout`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oauth-status", provider] });
      qc.invalidateQueries({ queryKey: ["provider-settings"] });
      qc.invalidateQueries({ queryKey: ["ai-providers"] });
    },
  });
}
