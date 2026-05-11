import type { Task, TaskQueryInput, TaskStatus } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useLiveQuery } from "@tanstack/react-db";
import { eq, not } from "@tanstack/db";
import { tasksCollection } from "@/collections/tasks";
import { api } from "@/api/client";
import { insertEntityInto, patchEntityIn, removeEntityFrom, type Snapshot } from "@/lib/cache-deltas";
import { createOptimisticMutation } from "@/lib/optimistic-mutation";
import { randomUUID } from "@/lib/uuid";

// Reusable builder for an optimistic Task row. The id is the same
// UUID the mutationFn will send to the server, so the optimistic
// row is interactive (no temp prefix → 404 race).
function makeOptimisticTask(input: {
  id: string;
  title: string;
  status?: TaskStatus;
  description?: string | null;
  priority?: "low" | "medium" | "high" | "urgent" | null;
  dueDate?: string | null;
  projectId?: string | null;
  contexts?: string[];
}): Task {
  const now = new Date();
  return {
    id: input.id,
    title: input.title,
    status: input.status ?? "inbox",
    kind: "user",
    description: input.description ?? null,
    priority: input.priority ?? null,
    energyLevel: null,
    isFocusedToday: false,
    dueDate: input.dueDate ? new Date(input.dueDate) : null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    contexts: input.contexts ?? null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: input.projectId ?? null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNum: 0,
    createdAt: now,
    updatedAt: now,
    labels: [],
  };
}

function taskCachePredicate(task: Task) {
  return (key: readonly unknown[]) => {
    if (key[0] !== "tasks") return false;
    const filter = (key[1] ?? {}) as {
      status?: string;
      projectId?: string;
      kind?: "user" | "all";
    };
    if (filter.status && filter.status !== task.status) return false;
    if (filter.projectId && filter.projectId !== task.projectId) return false;
    if ((filter.kind ?? "user") === "user" && task.kind !== "user") return false;
    return true;
  };
}


export function useTasks(filter?: {
  status?: TaskStatus;
  projectId?: string;
  includeArchived?: boolean;
  kind?: "user" | "all";
}) {
  const live = useLiveQuery((q) => {
    let chain = q.from({ tasks: tasksCollection });
    if (filter?.status) {
      const status = filter.status;
      chain = chain.where(({ tasks }) => eq(tasks.status, status));
    }
    if (filter?.projectId) {
      const projectId = filter.projectId;
      chain = chain.where(({ tasks }) => eq(tasks.projectId, projectId));
    }
    if ((filter?.kind ?? "user") === "user") {
      chain = chain.where(({ tasks }) => eq(tasks.kind, "user"));
    }
    if (!filter?.includeArchived) {
      chain = chain.where(({ tasks }) => not(eq(tasks.status, "archived")));
    }
    return chain;
  }, [filter?.status, filter?.projectId, filter?.kind, filter?.includeArchived]);

  return {
    data: live.data as Task[] | undefined,
    isLoading: live.status === "loading" || live.status === "idle",
    isError: live.status === "error",
    isPending: live.status === "loading",
    isSuccess: live.status === "ready",
  };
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
  const live = useLiveQuery(
    (q) =>
      q
        .from({ tasks: tasksCollection })
        .where(({ tasks }) => eq(tasks.id, taskId ?? "__none__"))
        .findOne(),
    [taskId],
  );

  return {
    data: (taskId ? live.data : undefined) as Task | undefined,
    isLoading: !!taskId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

const useCaptureTaskInner = createOptimisticMutation<
  { raw: string; id: string },
  Task,
  { snapshots: Snapshot[] }
>({
  mutationFn: ({ raw, id }) => api.post<Task>("/tasks/capture", { id, raw }),
  apply: (qc, { raw, id }) => {
    const optimistic = makeOptimisticTask({ id, title: raw, status: "inbox" });
    const snapshots = insertEntityInto<Task>(qc, {
      predicate: taskCachePredicate(optimistic),
      entity: optimistic,
      position: "prepend",
    });
    return { snapshots };
  },
  invalidateOnSettle: [["tasks"], ["tasks-query"]],
  errorToast: "Couldn't capture task.",
});

export function useCaptureTask() {
  const inner = useCaptureTaskInner();
  // Wrap so callers keep passing a string; we allocate the id and
  // pass it into both the apply phase and the network call.
  return {
    ...inner,
    mutate: (raw: string, options?: Parameters<typeof inner.mutate>[1]) =>
      inner.mutate({ raw, id: randomUUID() }, options),
    mutateAsync: (raw: string, options?: Parameters<typeof inner.mutateAsync>[1]) =>
      inner.mutateAsync({ raw, id: randomUUID() }, options),
  };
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
  const insert = (body: CreateTaskBody) => {
    const now = new Date();
    const id = randomUUID();
    const optimistic: Task = {
      id,
      title: body.title,
      status: body.status ?? "inbox",
      kind: "user",
      description: body.description ?? null,
      priority: body.priority ?? null,
      energyLevel: null,
      isFocusedToday: false,
      dueDate: body.dueDate ? new Date(body.dueDate) : null,
      startDate: body.startDate ? new Date(body.startDate) : null,
      reviewAt: null,
      completedAt: null,
      contexts: body.contexts ?? null,
      recurrence: null,
      attachments: null,
      checklist: null,
      projectId: body.projectId ?? null,
      sectionId: null,
      parentTaskId: null,
      assigneeId: null,
      clarifyLastRunId: null,
      clarifyLastTouchedAt: null,
      clarifyReviewedAt: null,
      blockerReason: null,
      blockedBy: null,
      blocks: null,
      orderNum: 0,
      createdAt: now,
      updatedAt: now,
      labels: [],
    };
    return tasksCollection.insert(optimistic);
  };

  return {
    mutate: (
      body: CreateTaskBody,
      options?: { onSuccess?: (task: Task) => void; onError?: (err: unknown) => void },
    ) => {
      const tx = insert(body);
      tx.isPersisted.promise
        .then(() => {
          const created = tasksCollection.get(tx.mutations[0].key as string);
          if (created && options?.onSuccess) options.onSuccess(created);
        })
        .catch((err) => {
          toast.error("Couldn't create task.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (body: CreateTaskBody) => {
      const tx = insert(body);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't create task.");
        throw err;
      }
      return tasksCollection.get(tx.mutations[0].key as string) as Task;
    },
    isPending: false,
  };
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

export const useUpdateTask = createOptimisticMutation<
  { taskId: string } & Partial<Task>,
  Task,
  { snapshots: Snapshot[] }
>({
  mutationFn: ({ taskId, ...body }) =>
    api.patch<Task>(`/tasks/${taskId}`, body),
  apply: (qc, { taskId, ...patch }) => {
    const snapshots = patchEntityIn<Task>(qc, {
      listPredicate: (key) =>
        key[0] === "tasks" && typeof key[1] !== "string",
      detailKey: ["tasks", taskId],
      id: taskId,
      patch: patch as Partial<Task>,
    });
    // tasks-query has a different shape (`{ tasks, total, facets }`)
    // — patch each cached query inline. Snapshot the whole result for
    // cheap restore.
    const queried = qc.getQueriesData<TaskQueryResult>({
      queryKey: ["tasks-query"],
    });
    for (const [key, value] of queried) {
      if (!value?.tasks?.some((t) => t.id === taskId)) continue;
      snapshots.push([key, value]);
      qc.setQueryData(key, {
        ...value,
        tasks: value.tasks.map((t) =>
          t.id === taskId ? { ...t, ...patch } : t,
        ),
      });
    }
    return { snapshots };
  },
  // When the patch includes `contexts`, labels are affected — invalidate
  // the relevant label caches on success (same effect as the bespoke
  // onSettled guard, but runs only on the success path where we have input).
  confirm: (qc, _output, { taskId, ...patch }) => {
    if ("contexts" in patch) {
      qc.invalidateQueries({ queryKey: ["labels"] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
      qc.invalidateQueries({ queryKey: ["task-labels", taskId] });
    }
  },
  invalidateOnSettle: [["tasks"], ["tasks-query"]],
  errorToast: "Couldn't update task.",
});

export interface DeleteTaskResult {
  ok: true;
  action: "archived" | "deleted";
  task?: Task;
}

export const useDeleteTask = createOptimisticMutation<
  string,
  DeleteTaskResult,
  { snapshots: Snapshot[] }
>({
  mutationFn: (taskId) => api.delete<DeleteTaskResult>(`/tasks/${taskId}`),
  apply: (qc, taskId) => {
    const snapshots = removeEntityFrom<Task>(qc, {
      predicate: (key) => key[0] === "tasks" && typeof key[1] !== "string",
      id: taskId,
    });
    // tasks-query has a different shape (`{ tasks, total, facets }`) — handle inline.
    const queried = qc.getQueriesData<TaskQueryResult>({
      queryKey: ["tasks-query"],
    });
    for (const [key, value] of queried) {
      if (!value?.tasks?.some((t) => t.id === taskId)) continue;
      snapshots.push([key, value]);
      qc.setQueryData(key, {
        ...value,
        tasks: value.tasks.filter((t) => t.id !== taskId),
        total: Math.max(0, value.total - 1),
      });
    }
    return { snapshots };
  },
  // The server can return `action: "archived"` instead of "deleted",
  // meaning the task was soft-deleted and returned as `data.task`. In
  // that case the optimistic removal was wrong — restore it and patch
  // with the real task. On confirmed delete, also drop the detail cache.
  confirm: (qc, data, taskId) => {
    if (data.action === "deleted") {
      qc.removeQueries({ queryKey: ["tasks", taskId], exact: true });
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
      qc.invalidateQueries({ queryKey: ["tasks", taskId] });
    }
  },
  invalidateOnSettle: [["tasks"], ["tasks-query"]],
  errorToast: "Couldn't delete task.",
});
