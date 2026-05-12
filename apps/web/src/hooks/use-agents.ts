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

// Mirrors the cloud-side ToolCategory in apps/cloud/src/lib/ai-tools.ts.
// Other categories the apps/server registry used (memory, web, search,
// agent, code, browser, shell) aren't implemented in cloud — keeping
// them here would just make the picker promise things that don't exist.
export type ToolCategory = "files" | "gtd" | "search";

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

interface AgentTaskHistoryPage {
  rows: AgentTaskRow[];
  total: number;
}

// Push-driven: use-ws invalidates ["agent-tasks"] / ["agent-task"] on every
// agent.* event (queued/started/completed/failed).

export function useAgentTasks(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-tasks", { taskId }],
    queryFn: () => api.get<AgentTaskRow[]>(`/agents/tasks?taskId=${taskId}`),
    enabled: !!taskId,
  });
}

export interface ActiveAgentTaskRef {
  id: string;
  status: AgentTaskRow["status"];
}

// Bulk lookup for in-flight agent_tasks (pending / running /
// discussion) across every agent the user can see. Used by task
// list rows and kanban cards to surface a "running" pill without
// each row firing its own /agents/tasks?taskId=... fetch.
// Push-driven: any agent.* WS event invalidates the `agent-tasks`
// query prefix in `use-ws.ts`, so the list reacts immediately when
// a run flips state.
export function useActiveAgentTaskIds() {
  return useQuery({
    queryKey: ["agent-tasks", "active"],
    queryFn: async () => {
      const rows = await api.get<AgentTaskRow[]>(
        "/agents/tasks?status=active",
      );
      // Map task_id → first matching agent_task. A single task can
      // only have one active agent_task at a time (per the
      // queueAgentTaskForTask guard), so first-match is sufficient.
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
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

// Open a fresh direct-chat session against a specific agent. Server
// creates a taskless agent_task (kind="agent-chat") and primes the
// LiaoranTaskAgent DO; the client opens the terminal drawer against
// the returned agentTaskId, where the user types the first message.
export function useStartAgentChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) =>
      api.post<{ agentTaskId: string; agentId: string; agentName: string }>(
        `/agents/${agentId}/chats`,
        {},
      ),
    onSuccess: (_data, agentId) => {
      qc.invalidateQueries({
        queryKey: ["agent-tasks-by-agent", { agentId }],
      });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

// User-triggered end of an agent-chat session. Marks the agent_task
// completed so the next sidebar click starts a fresh chat row instead
// of reopening this one.
export function useEndAgentChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentTaskId: string) =>
      api.post<{ ok: boolean }>(`/agents/tasks/${agentTaskId}/end-chat`, {}),
    onSuccess: (_data, agentTaskId) => {
      qc.invalidateQueries({ queryKey: ["agent-task", agentTaskId] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["agent-tasks-by-agent"] });
    },
  });
}

// Hard-delete a single agent_task. Server gates on terminal state
// (completed / failed) and wipes the per-task DO before removing the
// D1 row. Returns 409 with code:"run_active" if the user tries to
// delete a live run — the UI hides the button in that state, but the
// route guards as well so a stale tab can't slip through.
export function useDeleteAgentTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentTaskId: string) =>
      api.delete<{ ok: boolean }>(`/agents/tasks/${agentTaskId}`),
    onSuccess: (_data, agentTaskId) => {
      qc.invalidateQueries({ queryKey: ["agent-task", agentTaskId] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["agent-tasks-by-agent"] });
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

// useChatAgainAgentTask was removed alongside the run-driver. The
// terminal composer now sends new turns through chat.sendMessage on
// useAgentTaskChat, which lands on the same LiaoranTaskAgent DO and
// queues into the next inference step (no new agent_task row).

// useAgentTaskTranscript was removed alongside the run-driver. Live
// transcripts now stream from LiaoranTaskAgent's Think session via
// useAgentTaskChat (see hooks/use-agent-task-chat.ts).

export interface AgentTaskDetail extends AgentTaskRow {
  agentName: string | null;
  /**
   * Effective project binding for this run, computed by the server
   * via beforeTurn's priority chain (set_workspace override →
   * task.projectId → null). `null` = the run is using its per-task
   * scratch workspace. Approximate when the agent flipped
   * `set_workspace` mid-run; only the latest binding is reflected.
   */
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
