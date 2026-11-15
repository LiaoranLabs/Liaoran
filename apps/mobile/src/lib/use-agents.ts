import type { AgentTaskStatus } from "@liaoran/shared";
import type { BotConfig } from "@liaoran/shared";
import type { AgentRunRequestBody } from "@liaoran/shared/agent/run-request";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSpaceApi } from "./space-api";

export interface AgentSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
  botConfig: BotConfig | null;
}

export interface AgentTaskRow {
  id: string;
  agentId: string;
  agentName?: string | null;
  taskId: string | null;
  taskTitle?: string | null;
  kind: string;
  triggerCommentId?: string | null;
  status: AgentTaskStatus;
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ActiveAgentTaskRef {
  id: string;
  status: AgentTaskRow["status"];
}

export interface UseAgentsOptions {
  includeHumans?: boolean;
  enabled?: boolean;
}

export function useAgents(options: UseAgentsOptions = {}) {
  const api = useSpaceApi();
  const includeHumans = options.includeHumans === true;
  return useQuery({
    queryKey: includeHumans ? ["agents", { includeHumans }] : ["agents"],
    queryFn: () =>
      api.get<AgentSummary[]>(
        includeHumans ? "/agents?includeHumans=1" : "/agents",
      ),
    enabled: options.enabled ?? true,
    staleTime: 5 * 60_000,
  });
}

export function useActiveAgentTaskIds() {
  const api = useSpaceApi();
  return useQuery({
    queryKey: ["agent-tasks", "active"],
    queryFn: async () => {
      const rows = await api.get<AgentTaskRow[]>("/agents/tasks?status=active");
      const map = new Map<string, ActiveAgentTaskRef>();
      for (const r of rows) {
        if (r.taskId && !map.has(r.taskId)) {
          map.set(r.taskId, { id: r.id, status: r.status });
        }
      }
      return map;
    },
  });
}

export function useAgentTasks(taskId: string | null | undefined) {
  const api = useSpaceApi();
  return useQuery({
    queryKey: ["agent-tasks", { taskId }],
    queryFn: () => api.get<AgentTaskRow[]>(`/agents/tasks?taskId=${taskId}`),
    enabled: !!taskId,
  });
}

export interface AgentTaskDetail extends AgentTaskRow {
  agentName: string | null;
  workspaceProjectId: string | null;
  workspaceProjectName: string | null;
}

export function useAgentTaskDetail(agentTaskId: string | null | undefined) {
  const api = useSpaceApi();
  return useQuery({
    queryKey: ["agent-task", agentTaskId],
    queryFn: () => api.get<AgentTaskDetail>(`/agents/tasks/${agentTaskId}`),
    enabled: !!agentTaskId,
  });
}

export function useRunAgent() {
  const api = useSpaceApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      ...body
    }: AgentRunRequestBody & { agentId: string }) =>
      api.post<{ id: string }>(`/agents/${agentId}/run`, body),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({
        queryKey: ["agent-tasks", { taskId: vars.taskId }],
      });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useStopAgentTask() {
  const api = useSpaceApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentTaskId,
    }: {
      agentTaskId: string;
      taskId?: string | null;
    }) => api.post<{ ok: boolean }>(`/agents/tasks/${agentTaskId}/stop`, {}),
    onSuccess: (_data, vars) => {
      if (vars.taskId) {
        qc.invalidateQueries({
          queryKey: ["agent-tasks", { taskId: vars.taskId }],
        });
      }
      qc.invalidateQueries({ queryKey: ["agent-task", vars.agentTaskId] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}
