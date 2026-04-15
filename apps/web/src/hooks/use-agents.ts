import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

const AGENT_POLL_INTERVAL_MS = 3000;

function isActiveTaskStatus(status: AgentTask["status"] | undefined): boolean {
  return status === "pending" || status === "running";
}

function getAgentTaskRefetchInterval(data: AgentTask | AgentTask[] | undefined): number | false {
  if (!data) return AGENT_POLL_INTERVAL_MS;
  if (Array.isArray(data)) {
    return data.some((task) => isActiveTaskStatus(task.status)) ? AGENT_POLL_INTERVAL_MS : false;
  }
  return isActiveTaskStatus(data.status) ? AGENT_POLL_INTERVAL_MS : false;
}

interface BotConfig {
  provider: "ollama" | "claude" | "openai" | "openrouter" | "openai-codex" | "github-copilot";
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

export function useUpdateAgent(projectId?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      projectId: overrideProjectId,
      ...data
    }: {
      id: string;
      projectId?: string;
      name?: string;
      provider?: string;
      model?: string;
      persona?: string;
      systemPrompt?: string;
      tools?: string[];
      ollamaBaseUrl?: string;
    }) => {
      const scopedProjectId = overrideProjectId ?? projectId;
      const qs = scopedProjectId ? `?projectId=${scopedProjectId}` : "";
      return api.patch<Agent>(`/agents/${id}${qs}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["agents"] });
      queryClient.invalidateQueries({ queryKey: ["project-agents"] });
    },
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
  cardId: string | null;
  kind: "card";
  status: "pending" | "running" | "completed" | "failed";
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  totalInputTokens: number | null;
  totalOutputTokens: number | null;
  totalCacheReadTokens: number | null;
  totalCost: number | null;
  turnCount: number | null;
  resumeFromTaskId: string | null;
  modelId: string | null;
  contextWindow: number | null;
  cardName: string | null;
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
    placeholderData: (previousData) => previousData,
    refetchInterval: (query) => getAgentTaskRefetchInterval(query.state.data),
  });
}

export function useAgentTasks(cardId: string) {
  return useQuery({
    queryKey: ["agent-tasks", cardId],
    queryFn: () => api.get<AgentTask[]>(`/agents/tasks?cardId=${cardId}`),
    enabled: !!cardId,
    placeholderData: (previousData) => previousData,
    refetchInterval: (query) => getAgentTaskRefetchInterval(query.state.data),
  });
}

export function useAgentTasksByAgent(agentId: string) {
  return useQuery({
    queryKey: ["agent-tasks-by-agent", agentId],
    queryFn: () => api.get<AgentTask[]>(`/agents/tasks?agentId=${agentId}`),
    enabled: !!agentId,
    placeholderData: (previousData) => previousData,
    refetchInterval: (query) => getAgentTaskRefetchInterval(query.state.data),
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

export function useRunAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, cardId }: { agentId: string; cardId: string }) =>
      api.post<{ id: string }>(`/agents/${agentId}/run`, { cardId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["agent-tasks"] });
      queryClient.invalidateQueries({ queryKey: ["cards"] });
    },
  });
}

export type ToolCategory = "files" | "search" | "shell" | "board" | "memory" | "web" | "agent" | "code" | "browser";

export interface ToolInfo {
  name: string;
  description: string;
  isReadOnly: boolean;
  category: ToolCategory;
}

export function useAvailableTools() {
  return useQuery({
    queryKey: ["available-tools"],
    queryFn: () => api.get<ToolInfo[]>("/ai/tools"),
  });
}

export function useDefaultSkills() {
  return useQuery({
    queryKey: ["default-skills"],
    queryFn: () => api.get<{ skills: Array<{ name: string; description: string }> }>("/ai/default-skills"),
  });
}

export function useProviderSettings() {
  return useQuery({
    queryKey: ["provider-settings"],
    queryFn: () => api.get<Record<string, { configured: boolean; baseUrl?: string; maskedKey?: string }>>("/ai/provider-settings"),
  });
}

export function useUpdateProviderSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, ...data }: { provider: string; apiKey?: string; baseUrl?: string }) =>
      api.put<{ ok: boolean; modelCount?: number; error?: string }>(`/ai/provider-settings/${provider}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["provider-settings"] });
      queryClient.invalidateQueries({ queryKey: ["providers"] });
      queryClient.invalidateQueries({ queryKey: ["provider-models"] });
    },
  });
}

export function useDeleteProviderSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) =>
      api.delete(`/ai/provider-settings/${provider}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["provider-settings"] });
      queryClient.invalidateQueries({ queryKey: ["providers"] });
    },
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

export function useTestModel() {
  return useMutation({
    mutationFn: (data: { provider: string; model: string }) =>
      api.post<{ ok: boolean; response?: string; error?: string }>("/ai/test-model", data),
  });
}

/** Generic OAuth hooks — work for any OAuth provider (openai-codex, github-copilot, etc.) */

export function useOAuthStatus(provider: string) {
  return useQuery({
    queryKey: ["oauth-status", provider],
    queryFn: () => api.get<{ configured: boolean; accountId?: string }>(`/ai/oauth/${provider}/status`),
    enabled: !!provider,
  });
}

export function useOAuthLogin(provider: string) {
  return useMutation({
    mutationFn: () => api.post<{ url: string }>(`/ai/oauth/${provider}/login`),
  });
}

export function useOAuthLogout(provider: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ success: boolean }>(`/ai/oauth/${provider}/logout`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["oauth-status", provider] });
      queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
    },
  });
}
