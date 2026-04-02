import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

interface BotConfig {
  provider: "ollama" | "claude" | "openai";
  model: string;
  persona: string;
  systemPrompt: string;
  tools: string[];
  ollamaBaseUrl?: string;
}

export interface Agent {
  id: string;
  name: string;
  email: string;
  botConfig: BotConfig | null;
}

interface PersonaTemplate {
  persona: string;
  systemPrompt: string;
  tools: string[];
}

export function useAgents() {
  return useQuery({
    queryKey: ["agents"],
    queryFn: () => api.get<Agent[]>("/agents"),
  });
}

export function usePersonas() {
  return useQuery({
    queryKey: ["agent-personas"],
    queryFn: () => api.get<Record<string, PersonaTemplate>>("/agents/personas"),
  });
}

export function useOllamaModels() {
  return useQuery({
    queryKey: ["ollama-models"],
    queryFn: () => api.get<string[]>("/ai/providers/ollama/models"),
    retry: false,
  });
}

export function useCreateAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      name: string;
      persona: string;
      provider: string;
      model: string;
      systemPrompt?: string;
      tools?: string[];
    }) => api.post<Agent>("/agents", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useUpdateAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      name?: string;
      model?: string;
      persona?: string;
      systemPrompt?: string;
      tools?: string[];
    }) => api.patch<Agent>(`/agents/${id}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useDeleteAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/agents/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useTestProvider() {
  return useMutation({
    mutationFn: (provider: string) =>
      api.post<{ ok: boolean; error?: string; modelCount?: number }>(
        `/ai/providers/${provider}/test`
      ),
  });
}
