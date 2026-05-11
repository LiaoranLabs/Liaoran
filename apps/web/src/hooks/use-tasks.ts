import type { Task, TaskQueryInput, TaskStatus } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useLiveQuery } from "@tanstack/react-db";
import { createOptimisticAction, eq, not } from "@tanstack/db";
import { tasksCollection } from "@/collections/tasks";
import { queryClient } from "@/query-client";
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

interface CaptureTaskInput {
  raw: string;
  id: string;
}

const captureTaskAction = createOptimisticAction<CaptureTaskInput>({
  onMutate: ({ raw, id }) => {
    const now = new Date();
    const optimistic: Task = {
      id,
      title: raw,
      status: "inbox",
      kind: "user",
      description: null,
      priority: null,
      energyLevel: null,
      isFocusedToday: false,
      dueDate: null,
      startDate: null,
      reviewAt: null,
      completedAt: null,
      contexts: null,
      recurrence: null,
      attachments: null,
      checklist: null,
      projectId: null,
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
    tasksCollection.insert(optimistic);
  },
  mutationFn: async ({ raw, id }) => {
    await api.post<Task>("/tasks/capture", { id, raw });
    // Server may have parsed extra fields out of `raw` — refetch so
    // the optimistic guess is replaced with the canonical row.
    await queryClient.refetchQueries({ queryKey: ["tasks-collection"] });
    queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
  },
});

export function useCaptureTask() {
  return {
    mutate: (
      raw: string,
      options?: { onSuccess?: (task: Task) => void; onError?: (err: unknown) => void },
    ) => {
      const id = randomUUID();
      const tx = captureTaskAction({ raw, id });
      tx.isPersisted.promise
        .then(() => {
          const captured = tasksCollection.get(id);
          if (captured && options?.onSuccess) options.onSuccess(captured);
        })
        .catch((err) => {
          toast.error("Couldn't capture task.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (raw: string): Promise<Task> => {
      const id = randomUUID();
      const tx = captureTaskAction({ raw, id });
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't capture task.");
        throw err;
      }
      return tasksCollection.get(id) as Task;
    },
    isPending: false,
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

export function useUpdateTask() {
  return {
    mutate: (
      vars: { taskId: string } & Partial<Task>,
      options?: { onSuccess?: (task: Task) => void; onError?: (err: unknown) => void },
    ) => {
      const { taskId, ...patch } = vars;
      const tx = tasksCollection.update(taskId, (draft) => {
        Object.assign(draft, patch);
      });
      tx.isPersisted.promise
        .then(() => {
          const updated = tasksCollection.get(taskId);
          if (updated && options?.onSuccess) options.onSuccess(updated);
        })
        .catch((err) => {
          toast.error("Couldn't update task.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: { taskId: string } & Partial<Task>) => {
      const { taskId, ...patch } = vars;
      const tx = tasksCollection.update(taskId, (draft) => {
        Object.assign(draft, patch);
      });
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't update task.");
        throw err;
      }
      return tasksCollection.get(taskId) as Task;
    },
    isPending: false,
  };
}

export interface DeleteTaskResult {
  ok: true;
  action: "archived" | "deleted";
  task?: Task;
}

const deleteTaskAction = createOptimisticAction<string>({
  onMutate: (taskId) => {
    // Optimistically remove. If the server says "archived", we'll
    // re-insert it inside mutationFn from the returned task.
    tasksCollection.delete(taskId);
  },
  mutationFn: async (taskId) => {
    const result = await api.delete<DeleteTaskResult>(`/tasks/${taskId}`);
    if (result.action === "archived" && result.task) {
      // Server soft-deleted — write the archived row back into the
      // collection so the user sees the archived version. Use the
      // utils.writeInsert direct-write API (bypasses the onInsert
      // handler — we don't want to re-POST).
      tasksCollection.utils.writeInsert(result.task);
    }
    // For "deleted", the optimistic remove already matches server
    // state. The WS task.deleted broadcast (handled in Task 10)
    // will confirm to other tabs.
    await queryClient.refetchQueries({ queryKey: ["tasks-collection"] });
    queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
  },
});

export function useDeleteTask() {
  return {
    mutate: (
      taskId: string,
      options?: { onSuccess?: (data: DeleteTaskResult) => void; onError?: (err: unknown) => void },
    ) => {
      const tx = deleteTaskAction(taskId);
      tx.isPersisted.promise
        .then(() => {
          const stillPresent = tasksCollection.get(taskId);
          options?.onSuccess?.({
            ok: true,
            action: stillPresent ? "archived" : "deleted",
            task: stillPresent ?? undefined,
          });
        })
        .catch((err) => {
          toast.error("Couldn't delete task.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (taskId: string): Promise<DeleteTaskResult> => {
      const tx = deleteTaskAction(taskId);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't delete task.");
        throw err;
      }
      const stillPresent = tasksCollection.get(taskId);
      return {
        ok: true,
        action: stillPresent ? "archived" : "deleted",
        task: stillPresent ?? undefined,
      };
    },
    isPending: false,
  };
}
