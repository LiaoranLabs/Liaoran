import type { BotConfig } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface AgentSummary {
  id: string;
  name: string;
  email: string;
  botConfig: BotConfig | null;
}

export type ToolCategory =
  | "files"
  | "search"
  | "shell"
  | "board"
  | "memory"
  | "web"
  | "agent"
  | "code"
  | "browser";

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
    staleTime: Infinity,
  });
}

export interface AgentTaskRow {
  id: string;
  agentId: string;
  agentName?: string | null;
  taskId: string;
  status: "pending" | "running" | "completed" | "failed";
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export function useAgentTasks(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-tasks", { taskId }],
    queryFn: () => api.get<AgentTaskRow[]>(`/agents/tasks?taskId=${taskId}`),
    enabled: !!taskId,
    refetchInterval: (q) => {
      const rows = q.state.data;
      const hasActive = Array.isArray(rows)
        ? rows.some((r) => r.status === "pending" || r.status === "running")
        : false;
      return hasActive ? 2000 : false;
    },
  });
}

export function useRunAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, taskId }: { agentId: string; taskId: string }) =>
      api.post<{ id: string }>(`/agents/${agentId}/run`, { taskId }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["agent-tasks", { taskId: vars.taskId }] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useStopAgentTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentTaskId }: { agentTaskId: string; taskId: string }) =>
      api.post<{ ok: boolean }>(`/agents/tasks/${agentTaskId}/stop`, {}),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["agent-tasks", { taskId: vars.taskId }] });
    },
  });
}

export interface AgentTaskDetail extends AgentTaskRow {
  agentName: string | null;
  logs: Array<{
    step: number;
    type: string;
    toolName?: string;
    args?: Record<string, unknown>;
    result?: string;
    text?: string;
    timestamp: string;
  }>;
}

export function useAgentTaskDetail(agentTaskId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-task", agentTaskId],
    queryFn: () => api.get<AgentTaskDetail>(`/agents/tasks/${agentTaskId}`),
    enabled: !!agentTaskId,
    refetchInterval: (q) => {
      const data = q.state.data;
      const isActive = data?.status === "pending" || data?.status === "running";
      return isActive ? 2000 : false;
    },
  });
}

export function useAgents() {
  return useQuery({
    queryKey: ["agents"],
    queryFn: () => api.get<AgentSummary[]>("/agents"),
  });
}

export function useUpdateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      ...body
    }: {
      agentId: string;
      name?: string;
      persona?: string;
      systemPrompt?: string;
      tools?: string[];
      provider?: BotConfig["provider"];
      model?: string;
    }) => api.patch<AgentSummary>(`/agents/${agentId}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useCreateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      name: string;
      persona: string;
      systemPrompt?: string;
      tools?: string[];
      provider?: BotConfig["provider"];
      model?: string;
    }) => api.post<AgentSummary>("/agents", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useDeleteAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => api.delete(`/agents/${agentId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
}
