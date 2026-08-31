import type { AgentTaskStatus } from "@liaoran/shared";
import type { BotConfig } from "@liaoran/shared";
import type { AgentRunRequestBody } from "@liaoran/shared/agent/run-request";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/api/client";

const AGENT_HISTORY_PAGE_SIZE = 20;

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

interface AgentTaskHistoryPage {
  rows: AgentTaskRow[];
  total: number;
}

export function useAgentTasks(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-tasks", { taskId }],
    queryFn: () => api.get<AgentTaskRow[]>(`/agents/tasks?taskId=${taskId}`),
    enabled: !!taskId,
    staleTime: 15_000,
  });
}

export interface ActiveAgentTaskRef {
  id: string;
  status: AgentTaskRow["status"];
}

function selectActiveTaskMap(
  rows: AgentTaskRow[],
): Map<string, ActiveAgentTaskRef> {
  const map = new Map<string, ActiveAgentTaskRef>();
  for (const r of rows) {
    if (r.taskId && !map.has(r.taskId)) {
      map.set(r.taskId, { id: r.id, status: r.status });
    }
  }
  return map;
}

function selectWorkingAgentIds(rows: AgentTaskRow[]): Set<string> {
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.status === "pending" || r.status === "running") ids.add(r.agentId);
  }
  return ids;
}

function useActiveAgentTasks<T>(select: (rows: AgentTaskRow[]) => T) {
  return useQuery({
    queryKey: ["agent-tasks", "active"],
    queryFn: () => api.get<AgentTaskRow[]>("/agents/tasks?status=active"),
    select,
  });
}

export function useActiveAgentTaskIds() {
  return useActiveAgentTasks(selectActiveTaskMap);
}

export function useWorkingAgentIds() {
  return useActiveAgentTasks(selectWorkingAgentIds);
}

export function useAgentTasksByAgent(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-tasks", { agentId }],
    queryFn: () => api.get<AgentTaskRow[]>(`/agents/tasks?agentId=${agentId}`),
    enabled: !!agentId,
  });
}

export function useInfiniteAgentTasksByAgent(
  agentId: string | null | undefined,
) {
  return useInfiniteQuery({
    queryKey: ["agent-tasks", "agent-history", agentId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<AgentTaskHistoryPage>(
        `/agents/tasks?agentId=${agentId}&limit=${AGENT_HISTORY_PAGE_SIZE}&offset=${pageParam}&includeTotal=1`,
      ),
    enabled: !!agentId,
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.rows.length < AGENT_HISTORY_PAGE_SIZE) return undefined;
      return allPages.reduce((total, page) => total + page.rows.length, 0);
    },
  });
}

export function useRunAgent() {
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

export function useStartAgentChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) =>
      api.post<{ agentTaskId: string; agentId: string; agentName: string }>(
        `/agents/${agentId}/chats`,
        {},
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

export function useEndAgentChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentTaskId: string) =>
      api.post<{ ok: boolean }>(`/agents/tasks/${agentTaskId}/end-chat`, {}),
    onSuccess: (_data, agentTaskId) => {
      qc.invalidateQueries({ queryKey: ["agent-task", agentTaskId] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

export function useDeleteAgentTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentTaskId: string) =>
      api.delete<{ ok: boolean }>(`/agents/tasks/${agentTaskId}`),
    onSuccess: (_data, agentTaskId) => {
      qc.invalidateQueries({ queryKey: ["agent-task", agentTaskId] });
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

export interface AgentTaskDetail extends AgentTaskRow {
  agentName: string | null;

  workspaceProjectId: string | null;
  workspaceProjectName: string | null;
}

export function useAgentTaskDetail(agentTaskId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-task", agentTaskId],
    queryFn: () => api.get<AgentTaskDetail>(`/agents/tasks/${agentTaskId}`),
    enabled: !!agentTaskId,
  });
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

export function useAgent(agentId: string | null | undefined) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["agents", agentId],
    queryFn: () => api.get<AgentSummary>(`/agents/${agentId}`),
    enabled: !!agentId,
    placeholderData: () => {
      if (!agentId) return undefined;
      const list = qc.getQueryData<AgentSummary[]>(["agents"]);
      return list?.find((a) => a.id === agentId);
    },
  });
}
