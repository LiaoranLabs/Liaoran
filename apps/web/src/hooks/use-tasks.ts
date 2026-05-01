import type { Task, TaskStatus } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useTasks(filter?: {
  status?: TaskStatus;
  projectId?: string;
  areaId?: string;
  includeArchived?: boolean;
  kind?: "user" | "gtd-meta" | "all";
}) {
  const params = new URLSearchParams();
  if (filter?.status) params.set("status", filter.status);
  if (filter?.projectId) params.set("projectId", filter.projectId);
  if (filter?.areaId) params.set("areaId", filter.areaId);
  if (filter?.includeArchived) params.set("includeArchived", "true");
  if (filter?.kind) params.set("kind", filter.kind);
  const qs = params.toString();
  return useQuery({
    queryKey: ["tasks", filter ?? {}],
    queryFn: () => api.get<Task[]>(`/tasks${qs ? `?${qs}` : ""}`),
  });
}

export function useTask(taskId: string | null | undefined) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["tasks", taskId],
    queryFn: () => api.get<Task>(`/tasks/${taskId}`),
    enabled: !!taskId,
    // Seed from any cached list so the dialog renders instantly while a fresh
    // fetch goes out — avoids a spinner flash for tasks the user is looking at.
    placeholderData: () => {
      if (!taskId) return undefined;
      const lists = qc.getQueriesData<Task[]>({ queryKey: ["tasks"] });
      for (const [, data] of lists) {
        if (!Array.isArray(data)) continue;
        const found = data.find((t) => t?.id === taskId);
        if (found) return found;
      }
      return undefined;
    },
  });
}

export function useCaptureTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (raw: string) => api.post<Task>("/tasks/capture", { raw }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export interface ProcessInboxResult {
  taskId: string;
  agentTaskId: string;
  coachId: string;
  coachName: string;
}

/** Spin up a meta-task assigned to the GTD Coach and dispatch a run. */
export function useProcessInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ProcessInboxResult>("/inbox/process", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

export interface AskAiResult {
  taskId: string;
  metaTaskId: string;
  agentTaskId: string;
  coachId: string;
  coachName: string;
}

/** Ask the GTD Coach to triage a task. The coach is never assigned to the
 *  user's task; we spawn a child meta-task with the coach as its assignee
 *  and the coach applies field updates back to the original. */
export function useAskAI() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<AskAiResult>(`/tasks/${taskId}/ask-ai`, {}),
    onSuccess: (_data, taskId) => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks", taskId] });
      qc.invalidateQueries({ queryKey: ["coach-runs", taskId] });
    },
  });
}

export interface CoachRunRow {
  id: string;
  agentId: string;
  taskId: string; // the meta-task id
  triggerCommentId: string | null;
  status: "pending" | "running" | "completed" | "failed";
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  metaTaskTitle: string | null;
}

/** Coach runs that have been launched against a given user task via Ask AI.
 *  Polls while any are pending/running so the panel reflects live state. */
export function useCoachRunsForTask(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["coach-runs", taskId],
    queryFn: () => api.get<CoachRunRow[]>(`/tasks/${taskId}/coach-runs`),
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

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, ...body }: { taskId: string } & Partial<Task>) =>
      api.patch<Task>(`/tasks/${taskId}`, body),
    // Optimistically patch every cached copy of this task — both the
    // ["tasks", taskId] detail query and any list queries — so the UI
    // (status pill, detail dialog) reflects the change instantly instead
    // of waiting on the round trip + invalidation.
    //
    // The cache writes run BEFORE awaiting cancelQueries: callers commonly
    // open the detail dialog right after mutate() returns, so React renders
    // the dialog before any awaited microtask resumes — patching first keeps
    // the dialog from flashing stale data.
    onMutate: async (variables) => {
      const { taskId, ...patch } = variables;
      const prevDetail = qc.getQueryData<Task>(["tasks", taskId]);
      const prevLists = qc.getQueriesData<Task[]>({ queryKey: ["tasks"] });
      if (prevDetail) {
        qc.setQueryData<Task>(["tasks", taskId], { ...prevDetail, ...patch });
      }
      qc.setQueriesData<Task[]>({ queryKey: ["tasks"] }, (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((t) => (t?.id === taskId ? { ...t, ...patch } : t));
      });
      await qc.cancelQueries({ queryKey: ["tasks"] });
      return { prevDetail, prevLists };
    },
    onError: (_err, variables, ctx) => {
      if (!ctx) return;
      if (ctx.prevDetail) {
        qc.setQueryData(["tasks", variables.taskId], ctx.prevDetail);
      }
      for (const [key, data] of ctx.prevLists) {
        qc.setQueryData(key, data);
      }
    },
    onSettled: (_data, _err, variables) => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      if ("contexts" in variables) {
        qc.invalidateQueries({ queryKey: ["labels"] });
        qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
        qc.invalidateQueries({ queryKey: ["task-labels", variables.taskId] });
      }
    },
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => api.delete(`/tasks/${taskId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}
