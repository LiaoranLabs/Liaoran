import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high";

interface BotConfig {
  provider: "ollama" | "claude" | "openai" | "openrouter" | "openai-codex" | "github-copilot";
  model: string;
  persona: string;
  systemPrompt: string;
  tools: string[];
  ollamaBaseUrl?: string;
  thinkingLevel?: ThinkingLevel;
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
  auth: string;
  keyLabel?: string;
  keyPlaceholder?: string;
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
      thinkingLevel?: ThinkingLevel;
    }) => api.post<Agent>("/agents", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["agents"] });
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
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
      thinkingLevel?: ThinkingLevel;
    }) => {
      const scopedProjectId = overrideProjectId ?? projectId;
      const qs = scopedProjectId ? `?projectId=${scopedProjectId}` : "";
      return api.patch<Agent>(`/agents/${id}${qs}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["agents"] });
      queryClient.invalidateQueries({ queryKey: ["project-agents"] });
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });
}

export function useDeleteAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/agents/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["agents"] });
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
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
  type: "tool_call" | "tool_result" | "text" | "thinking" | "error";
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
  text?: string;
  timestamp: string;
}

export interface AgentTranscriptEntry {
  seq: number;
  ts: string;
  role: "system" | "user" | "assistant" | "toolResult" | "compaction";
  message: {
    role: string;
    content?: unknown;
    toolName?: string;
    [key: string]: unknown;
  };
  usage?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost: number;
  };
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

export function useAgentTaskTranscript(taskId: string, enabled = true) {
  return useQuery({
    queryKey: ["agent-task-transcript", taskId],
    queryFn: () =>
      api.get<{ taskId: string; transcript: AgentTranscriptEntry[] }>(`/agents/tasks/${taskId}/transcript`),
    enabled: !!taskId && enabled,
    refetchInterval: enabled ? 3000 : false,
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

export function useAgentTasksByAgent(agentId: string) {
  return useQuery({
    queryKey: ["agent-tasks-by-agent", agentId],
    queryFn: () => api.get<AgentTask[]>(`/agents/tasks?agentId=${agentId}`),
    enabled: !!agentId,
    refetchInterval: 5000,
  });
}

export async function fetchActiveAgentTasks() {
  const [pendingTasks, runningTasks] = await Promise.all([
    api.get<AgentTask[]>("/agents/tasks?status=pending"),
    api.get<AgentTask[]>("/agents/tasks?status=running"),
  ]);

  return [...pendingTasks, ...runningTasks];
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
      queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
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
      queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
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
    queryFn: () =>
      api.get<{ configured: boolean; accountId?: string; loginError?: string }>(
        `/ai/oauth/${provider}/status`,
      ),
    enabled: !!provider,
  });
}

export function useOAuthLogin(provider: string) {
  return useMutation({
    mutationFn: () => api.post<{ url: string }>(`/ai/oauth/${provider}/login`),
  });
}

export function useOAuthManualCode(provider: string) {
  return useMutation({
    mutationFn: (code: string) =>
      api.post<{ ok: boolean }>(`/ai/oauth/${provider}/manual-code`, { code }),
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
