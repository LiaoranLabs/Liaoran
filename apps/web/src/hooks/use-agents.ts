import type { BotConfig } from "@liaoran/shared";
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
  email: string;
  botConfig: BotConfig | null;
}

export type ToolCategory =
  | "files"
  | "search"
  | "shell"
  | "gtd"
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
  taskId: string | null;
  triggerCommentId?: string | null;
  status: "pending" | "running" | "completed" | "failed";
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
    refetchInterval: (q) => {
      const rows = q.state.data;
      const hasActive = Array.isArray(rows)
        ? rows.some((r) => r.status === "pending" || r.status === "running")
        : false;
      return hasActive ? 2000 : false;
    },
  });
}

export function useAgentTasksByAgent(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-tasks", { agentId }],
    queryFn: () => api.get<AgentTaskRow[]>(`/agents/tasks?agentId=${agentId}`),
    enabled: !!agentId,
    refetchInterval: (q) => {
      const rows = q.state.data;
      const hasActive = Array.isArray(rows)
        ? rows.some((r) => r.status === "pending" || r.status === "running")
        : false;
      return hasActive ? 5000 : false;
    },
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
    refetchInterval: (q) => {
      const pages = q.state.data?.pages ?? [];
      const hasActive = pages.some((page) =>
        page.rows.some((r) => r.status === "pending" || r.status === "running"),
      );
      return hasActive ? 5000 : false;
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
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useStopAgentTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentTaskId }: { agentTaskId: string; taskId?: string | null }) =>
      api.post<{ ok: boolean }>(`/agents/tasks/${agentTaskId}/stop`, {}),
    onSuccess: (_data, vars) => {
      if (vars.taskId) {
        qc.invalidateQueries({ queryKey: ["agent-tasks", { taskId: vars.taskId }] });
      }
      qc.invalidateQueries({ queryKey: ["agent-task", vars.agentTaskId] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

export function useChatAgainAgentTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentTaskId,
      text,
    }: {
      agentTaskId: string;
      text: string;
    }) =>
      api.post<{ taskId: string; agentTaskId: string }>(
        `/agents/tasks/${agentTaskId}/chat-again`,
        { text },
      ),
    onSuccess: (data, vars) => {
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["agent-task", vars.agentTaskId] });
      qc.invalidateQueries({ queryKey: ["agent-task", data.agentTaskId] });
      qc.invalidateQueries({ queryKey: ["comments", { taskId: data.taskId }] });
      qc.invalidateQueries({ queryKey: ["tasks", data.taskId] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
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
    cacheWrite?: number;
    totalTokens?: number;
    cost: number;
  };
}

export function useAgentTaskTranscript(
  agentTaskId: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: ["agent-task-transcript", agentTaskId],
    queryFn: () =>
      api.get<{ taskId: string; transcript: AgentTranscriptEntry[] }>(
        `/agents/tasks/${agentTaskId}/transcript`,
      ),
    enabled: !!agentTaskId && enabled,
    refetchInterval: enabled ? 3000 : false,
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

/** Single agent — seeded from the list cache so the detail page renders instantly. */
export function useAgent(agentId: string | null | undefined) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["agents", agentId],
    queryFn: async () => {
      const list = await api.get<AgentSummary[]>("/agents");
      const found = list.find((a) => a.id === agentId);
      if (!found) throw new Error("Agent not found");
      qc.setQueryData(["agents"], list);
      return found;
    },
    enabled: !!agentId,
    placeholderData: () => {
      if (!agentId) return undefined;
      const list = qc.getQueryData<AgentSummary[]>(["agents"]);
      return list?.find((a) => a.id === agentId);
    },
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
