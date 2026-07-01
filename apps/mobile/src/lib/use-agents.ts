import type { BotConfig } from "@liaoran/shared";
import type { ToolCategory, ToolInfo } from "@liaoran/shared/agent/tools";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";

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
  status:
    | "pending"
    | "running"
    | "discussion"
    | "completed"
    | "failed";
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
}

export function useAgents(options: UseAgentsOptions = {}) {
  const includeHumans = options.includeHumans === true;
  return useQuery({
    queryKey: includeHumans ? ["agents", { includeHumans }] : ["agents"],
    queryFn: () =>
      api.get<AgentSummary[]>(
        includeHumans ? "/agents?includeHumans=1" : "/agents",
      ),
    staleTime: 5 * 60_000,
  });
}

/**
 * Bulk lookup for in-flight agent_tasks (pending / running / discussion)
 * keyed by task_id. Lets task list rows render a single "Running" pill
 * without each row firing its own /agents/tasks?taskId=… request.
 * Push-driven: any agent.* WS event invalidates the `agent-tasks`
 * prefix in use-ws.ts so the map stays fresh.
 */
export function useActiveAgentTaskIds() {
  return useQuery({
    queryKey: ["agent-tasks", "active"],
    queryFn: async () => {
      const rows = await api.get<AgentTaskRow[]>(
        "/agents/tasks?status=active",
      );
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

// The list endpoint filters by task_id, not agent_task_id, so the
// terminal needs this single-row fetch.
export function useAgentTaskDetail(agentTaskId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-task", agentTaskId],
    queryFn: () => api.get<AgentTaskDetail>(`/agents/tasks/${agentTaskId}`),
    enabled: !!agentTaskId,
  });
}

export function useRunAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      taskId,
      triggerCommentId,
    }: {
      agentId: string;
      taskId: string;
      triggerCommentId?: string;
    }) =>
      api.post<{ id: string }>(`/agents/${agentId}/run`, {
        taskId,
        ...(triggerCommentId ? { triggerCommentId } : {}),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["agent-tasks", { taskId: vars.taskId }] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

export function useStopAgentTask() {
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

interface AgentMutationBody {
  name: string;
  persona: string;
  systemPrompt?: string;
  tools?: string[];
  provider?: BotConfig["provider"];
  model?: string;
}

export function useCreateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AgentMutationBody) =>
      api.post<AgentSummary>("/agents", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useUpdateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      ...body
    }: { agentId: string } & Partial<AgentMutationBody>) =>
      api.patch<AgentSummary>(`/agents/${agentId}`, body),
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

export interface Persona {
  key: string;
  persona: string;
  systemPrompt: string;
  tools: string[];
}

export function usePersonas() {
  return useQuery({
    queryKey: ["personas"],
    queryFn: async () => {
      const raw = await api.get<Record<string, Omit<Persona, "key">>>(
        "/agents/personas",
      );
      return Object.entries(raw).map(([key, value]) => ({ key, ...value }));
    },
    staleTime: Infinity,
  });
}

export type { ToolCategory, ToolInfo };

export function useAvailableTools() {
  return useQuery({
    queryKey: ["available-tools"],
    queryFn: () => api.get<ToolInfo[]>("/ai/tools"),
    staleTime: Infinity,
  });
}
