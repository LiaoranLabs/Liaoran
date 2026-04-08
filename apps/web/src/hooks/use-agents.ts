import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

interface BotConfig {
  provider: "ollama" | "claude" | "openai" | "openrouter" | "openai-codex";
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

export interface ProviderInfo {
  name: string;
  label: string;
  configured: boolean;
}

export function useProviders() {
  return useQuery({
    queryKey: ["ai-providers"],
    queryFn: () => api.get<ProviderInfo[]>("/ai/providers"),
  });
}

export function useProviderModels(provider: string) {
  return useQuery({
    queryKey: ["ai-models", provider],
    queryFn: () => api.get<Array<{ id: string; name: string }>>(`/ai/providers/${provider}/models`),
    enabled: !!provider,
    retry: false,
  });
}

export function useOllamaModels() {
  return useQuery({
    queryKey: ["ai-models", "ollama"],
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
      provider?: string;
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

export interface AgentTask {
  id: string;
  agentId: string;
  cardId: string;
  status: "pending" | "running" | "completed" | "failed";
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface AgentStepLog {
  step: number;
  type: "tool_call" | "tool_result" | "text" | "error";
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
  text?: string;
  timestamp: string;
}

export function useAgentTaskLogs(taskId: string) {
  return useQuery({
    queryKey: ["agent-task-logs", taskId],
    queryFn: () =>
      api.get<AgentTask & { logs: AgentStepLog[] }>(`/agents/tasks/${taskId}`),
    enabled: !!taskId,
    refetchInterval: 3000,
  });
}

export function useAgentTasks(cardId: string) {
  return useQuery({
    queryKey: ["agent-tasks", cardId],
    queryFn: () => api.get<AgentTask[]>(`/agents/tasks?cardId=${cardId}`),
    enabled: !!cardId,
    refetchInterval: 3000, // Poll every 3s to get live updates
  });
}

export function useStopAgentTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<{ ok: boolean }>(`/agents/tasks/${taskId}/stop`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["agent-task-logs"] });
      queryClient.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

export interface ToolInfo {
  name: string;
  description: string;
  isReadOnly: boolean;
}

export function useAvailableTools() {
  return useQuery({
    queryKey: ["available-tools"],
    queryFn: () => api.get<ToolInfo[]>("/ai/tools"),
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

export function useCodexStatus() {
  return useQuery({
    queryKey: ["codex-status"],
    queryFn: () => api.get<{ configured: boolean; accountId?: string }>("/ai/oauth/openai-codex/status"),
  });
}

export function useCodexLogin() {
  return useMutation({
    mutationFn: () => api.post<{ url: string }>("/ai/oauth/openai-codex/login"),
  });
}

export function useCodexLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ success: boolean }>("/ai/oauth/openai-codex/logout"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["codex-status"] });
      queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
    },
  });
}
