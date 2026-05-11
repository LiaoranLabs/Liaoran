import type { Task, TaskQueryInput, TaskStatus } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";


export function useTasks(filter?: {
  status?: TaskStatus;
  projectId?: string;
  includeArchived?: boolean;
  kind?: "user" | "all";
}) {
  const params = new URLSearchParams();
  if (filter?.status) params.set("status", filter.status);
  if (filter?.projectId) params.set("projectId", filter.projectId);
  if (filter?.includeArchived) params.set("includeArchived", "true");
  if (filter?.kind) params.set("kind", filter.kind);
  const qs = params.toString();
  return useQuery({
    queryKey: ["tasks", filter ?? {}],
    queryFn: () => api.get<Task[]>(`/tasks${qs ? `?${qs}` : ""}`),
  });
}


export interface TaskQueryFacetValue {
  value: string;
  count: number;
}

export interface TaskQueryProjectFacet {
  id: string | null;
  name: string;
  count: number;
}

export interface TaskQueryLabelFacet {
  name: string;
  color: string | null;
  count: number;
}

export interface TaskQueryResult {
  tasks: Task[];
  total: number;
  limit: number;
  offset: number;
  facets?: {
    statuses: TaskQueryFacetValue[];
    priorities: TaskQueryFacetValue[];
    projects: TaskQueryProjectFacet[];
    labels: TaskQueryLabelFacet[];
    contexts: TaskQueryLabelFacet[];
    builtIn: TaskQueryFacetValue[];
  };
}

export function useTaskQuery(input: TaskQueryInput, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["tasks-query", input],
    queryFn: () => api.post<TaskQueryResult>("/tasks/query", input),
    enabled: options?.enabled ?? true,
  });
}

export function useTask(taskId: string | null | undefined) {
  // Push-driven: use-ws invalidates ["tasks"] on every task.* and agent.* event.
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
      const queriedLists = qc.getQueriesData<TaskQueryResult>({
        queryKey: ["tasks-query"],
      });
      for (const [, data] of queriedLists) {
        const found = data?.tasks?.find((t) => t?.id === taskId);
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}

// Subset of the server's `CreateTaskInput` that the quick-add dialog
// actually wires up. Keep this in lockstep with
// packages/shared/src/schemas/index.ts → CreateTaskInput.
export interface CreateTaskBody {
  title: string;
  status?: TaskStatus;
  description?: string | null;
  priority?: "low" | "medium" | "high" | "urgent" | null;
  dueDate?: string | null;
  startDate?: string | null;
  projectId?: string | null;
  /**
   * GTD contexts (`@phone`, `@home`, …). The server normalizes —
   * stripping/re-adding the leading `@` — so callers may pass either
   * form. Persisted both as JSON on the task row and as `kind="context"`
   * label rows in the join table.
   */
  contexts?: string[];
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTaskBody) => api.post<Task>("/tasks", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}

export interface ProcessInboxResult {
  agentTaskId: string;
  liaoranId: string;
  liaoranName: string;
}

/** Dispatch a taskless Liaoran run to clarify the inbox. */
export function useProcessInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ProcessInboxResult>("/inbox/process", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

// ── Sample inbox seeder (W2 onboarding walkthrough) ─────

export interface SampleInboxResult {
  created: boolean;
  taskIds: string[];
}

export function useSeedSampleInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<SampleInboxResult>("/inbox/sample/seed", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      qc.invalidateQueries({ queryKey: ["sample-inbox"] });
    },
  });
}

export function useClearSampleInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ deleted: number }>("/inbox/sample/clear", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      qc.invalidateQueries({ queryKey: ["sample-inbox"] });
    },
  });
}

/** Whether sample tasks currently exist. Drives the "Clear sample"
 *  affordance visibility on the inbox page. Polls infrequently via
 *  the standard staleTime; invalidated by seed/clear mutations above. */
export function useHasSampleInbox() {
  return useQuery<boolean>({
    queryKey: ["sample-inbox", "exists"],
    queryFn: async () => {
      const res = await api.get<{ exists: boolean }>("/inbox/sample/exists");
      return res?.exists ?? false;
    },
  });
}

export interface AskAiResult {
  taskId: string;
  agentTaskId: string;
  liaoranId: string;
  liaoranName: string;
}

/** Ask Liaoran to triage a task. Liaoran is never assigned to the
 *  user's task; we queue a Liaoran run and it applies field updates back to the
 *  original. */
export function useAskAI() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<AskAiResult>(`/tasks/${taskId}/ask-ai`, {}),
    onSuccess: (_data, taskId) => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      qc.invalidateQueries({ queryKey: ["tasks", taskId] });
      qc.invalidateQueries({ queryKey: ["clarify-history", taskId] });
    },
  });
}

export interface ClarifyRow {
  id: string;
  agentId: string;
  taskId: string;
  triggerCommentId: string | null;
  status: "pending" | "running" | "completed" | "failed";
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  targetTaskTitle: string | null;
}

// Clarify runs that have been launched against a given user task via Ask AI.
// Push-driven via use-ws (["clarify-history"] invalidated on task. and agent. events).
export function useClarifyHistoryForTask(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["clarify-history", taskId],
    queryFn: () => api.get<ClarifyRow[]>(`/tasks/${taskId}/clarify-history`),
    enabled: !!taskId,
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
      const prevTaskQueries = qc.getQueriesData<TaskQueryResult>({
        queryKey: ["tasks-query"],
      });
      if (prevDetail) {
        qc.setQueryData<Task>(["tasks", taskId], { ...prevDetail, ...patch });
      }
      qc.setQueriesData<Task[]>({ queryKey: ["tasks"] }, (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((t) => (t?.id === taskId ? { ...t, ...patch } : t));
      });
      qc.setQueriesData<TaskQueryResult>({ queryKey: ["tasks-query"] }, (old) => {
        if (!old) return old;
        return {
          ...old,
          tasks: old.tasks.map((t) => (t?.id === taskId ? { ...t, ...patch } : t)),
        };
      });
      await qc.cancelQueries({ queryKey: ["tasks"] });
      await qc.cancelQueries({ queryKey: ["tasks-query"] });
      return { prevDetail, prevLists, prevTaskQueries };
    },
    onError: (_err, variables, ctx) => {
      if (!ctx) return;
      if (ctx.prevDetail) {
        qc.setQueryData(["tasks", variables.taskId], ctx.prevDetail);
      }
      for (const [key, data] of ctx.prevLists) {
        qc.setQueryData(key, data);
      }
      for (const [key, data] of ctx.prevTaskQueries) {
        qc.setQueryData(key, data);
      }
    },
    onSettled: (_data, _err, variables) => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      if ("contexts" in variables) {
        qc.invalidateQueries({ queryKey: ["labels"] });
        qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
        qc.invalidateQueries({ queryKey: ["task-labels", variables.taskId] });
      }
    },
  });
}

export interface DeleteTaskResult {
  ok: true;
  action: "archived" | "deleted";
  task?: Task;
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.delete<DeleteTaskResult>(`/tasks/${taskId}`),
    onSuccess: (data, taskId) => {
      if (data.action === "deleted") {
        qc.removeQueries({ queryKey: ["tasks", taskId], exact: true });
        qc.setQueriesData<Task[]>({ queryKey: ["tasks"] }, (old) =>
          Array.isArray(old) ? old.filter((task) => task.id !== taskId) : old,
        );
        qc.setQueriesData<TaskQueryResult>({ queryKey: ["tasks-query"] }, (old) =>
          old
            ? {
                ...old,
                tasks: old.tasks.filter((task) => task.id !== taskId),
                total: Math.max(
                  0,
                  old.total - (old.tasks.some((task) => task.id === taskId) ? 1 : 0),
                ),
              }
            : old,
        );
      } else if (data.task) {
        qc.setQueryData<Task>(["tasks", taskId], data.task);
        qc.setQueriesData<Task[]>({ queryKey: ["tasks"] }, (old) =>
          Array.isArray(old)
            ? old.map((task) => (task.id === taskId ? data.task! : task))
            : old,
        );
        qc.setQueriesData<TaskQueryResult>({ queryKey: ["tasks-query"] }, (old) =>
          old
            ? {
                ...old,
                tasks: old.tasks.map((task) =>
                  task.id === taskId ? data.task! : task,
                ),
              }
            : old,
        );
      }
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      if (data.action !== "deleted") {
        qc.invalidateQueries({ queryKey: ["tasks", taskId] });
      }
    },
  });
}
