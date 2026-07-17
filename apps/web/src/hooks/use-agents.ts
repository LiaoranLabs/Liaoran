import type { AgentTaskStatus } from "@liaoran/shared";
import type { BotConfig } from "@liaoran/shared";
import type { ToolCategory, ToolInfo } from "@liaoran/shared/agent/tools";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/api/client";
import {
  pickAgentWriteBody,
  type AgentWriteBody,
} from "./agent-write-body";

const AGENT_HISTORY_PAGE_SIZE = 20;

export interface AgentSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
  botConfig: BotConfig | null;
}

export type { ToolCategory, ToolInfo };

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

// Push-driven: use-ws invalidates ["agent-tasks"] / ["agent-task"] on every
// agent.* event (queued/started/completed/failed).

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

// Map task_id → first matching agent_task. A single task can only
// have one active agent_task at a time (per the queueAgentTaskForTask
// guard), so first-match is sufficient.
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

// Agents with a run actually executing. Excludes "discussion": an
// open chat session parks in that status indefinitely and shouldn't
// light the sidebar up as busy.
function selectWorkingAgentIds(rows: AgentTaskRow[]): Set<string> {
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.status === "pending" || r.status === "running") ids.add(r.agentId);
  }
  return ids;
}

// One shared cache entry for in-flight agent_tasks (pending / running /
// discussion) across every agent the user can see; consumers project it
// through `select`. Push-driven: any agent.* WS event invalidates the
// `agent-tasks` query prefix in `use-ws.ts`, so consumers react
// immediately when a run flips state.
function useActiveAgentTasks<T>(select: (rows: AgentTaskRow[]) => T) {
  return useQuery({
    queryKey: ["agent-tasks", "active"],
    queryFn: () => api.get<AgentTaskRow[]>("/agents/tasks?status=active"),
    select,
  });
}

// Task list rows and kanban cards surface a "running" pill without
// each row firing its own /agents/tasks?taskId=... fetch.
export function useActiveAgentTaskIds() {
  return useActiveAgentTasks(selectActiveTaskMap);
}

/** Sidebar "working" indicator: ids of agents currently executing. */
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
    onSuccess: () => {
      // ["agent-tasks"] is a prefix of the by-agent query keys
      // (["agent-tasks", { agentId }] / ["agent-tasks", "agent-history", …]),
      // so this broad invalidate already refreshes them.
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
      ...input
    }: AgentWriteBody & { agentId: string }) =>
      api.patch<AgentSummary>(
        `/agents/${agentId}`,
        pickAgentWriteBody(input),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
}

export function useCreateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      input: AgentWriteBody & { name: string; persona: string },
    ) =>
      api.post<AgentSummary>("/agents", pickAgentWriteBody(input)),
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
