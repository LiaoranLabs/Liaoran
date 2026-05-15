import type { Task, TaskQueryInput, TaskStatus } from "@liaoran/shared";
import {
  type QueryClient,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLiveQuery } from "@tanstack/react-db";
import { createOptimisticAction, eq, not } from "@tanstack/db";
import { tasksCollection } from "@/collections/tasks";
import { queryClient } from "@/query-client";
import { api } from "@/api/client";
import { randomUUID } from "@/lib/uuid";
import { useCollectionMutation } from "@/lib/collection-mutation";

/**
 * Refresh task-related caches after a server-side mutation that bypasses
 * tasksCollection's CRUD wire (e.g. /inbox/process, /tasks/capture). The
 * collection refetches its list; ["tasks-query"] (server-side facets) and
 * any per-call extras are also invalidated.
 */
function refreshTaskCaches(qc: QueryClient, ...extras: QueryKey[]) {
  qc.refetchQueries({ queryKey: ["tasks-collection"] });
  qc.invalidateQueries({ queryKey: ["tasks-query"] });
  for (const key of extras) qc.invalidateQueries({ queryKey: key });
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
    // Sort by orderNum (kanban / section ordering), createdAt as tiebreaker
    // for tasks with no orderNum (e.g. inbox). The server's queryFn returns
    // rows in this order too, but live queries re-emit by entity key, so
    // we need to re-establish the order explicitly.
    return chain
      .orderBy(({ tasks }) => tasks.orderNum)
      .orderBy(({ tasks }) => tasks.createdAt);
  }, [filter?.status, filter?.projectId, filter?.kind, filter?.includeArchived]);

  return {
    data: live.data,
    isLoading: live.status === "loading" || live.status === "idle",
    isError: live.status === "error",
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
    data: taskId ? live.data : undefined,
    isLoading: !!taskId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

// Build a fully-shaped Task for optimistic insert. Server-derived fields
// (createdAt/updatedAt timestamps, server-side defaults) are replaced by
// the canonical row when the collection's auto-refetch lands after the
// POST handler resolves.
function buildOptimisticTask(
  id: string,
  overrides: {
    title: string;
    status?: TaskStatus;
    description?: string | null;
    priority?: Task["priority"];
    dueDate?: Date | null;
    startDate?: Date | null;
    contexts?: string[] | null;
    projectId?: string | null;
    sectionId?: string | null;
  },
): Task {
  const now = new Date();
  return {
    id,
    title: overrides.title,
    status: overrides.status ?? "inbox",
    kind: "user",
    description: overrides.description ?? null,
    priority: overrides.priority ?? null,
    energyLevel: null,
    isFocusedToday: false,
    dueDate: overrides.dueDate ?? null,
    startDate: overrides.startDate ?? null,
    reviewAt: null,
    completedAt: null,
    contexts: overrides.contexts ?? null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: overrides.projectId ?? null,
    sectionId: overrides.sectionId ?? null,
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

interface CaptureTaskInput {
  raw: string;
  id: string;
}

const captureTaskAction = createOptimisticAction<CaptureTaskInput>({
  onMutate: ({ raw, id }) => {
    tasksCollection.insert(buildOptimisticTask(id, { title: raw }));
  },
  mutationFn: async ({ raw, id }) => {
    await api.post<Task>("/tasks/capture", { id, raw });
    // Server may have parsed extra fields out of `raw` — refetch so
    // the optimistic guess is replaced with the canonical row.
    refreshTaskCaches(queryClient);
  },
});

// Real `isPending` state — capture awaits POST /tasks/capture (server-side
// text parsing) plus a refetch. Callers gate submit buttons on it to
// prevent double-submit.
export const useCaptureTask = () =>
  useCollectionMutation<string, Task>({
    run: async (raw) => {
      const id = randomUUID();
      await captureTaskAction({ raw, id }).isPersisted.promise;
      return tasksCollection.get(id) as Task;
    },
    errorToast: "Couldn't capture task.",
  });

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
  sectionId?: string | null;
  /**
   * GTD contexts (`@phone`, `@home`, …). The server normalizes —
   * stripping/re-adding the leading `@` — so callers may pass either
   * form. Persisted both as JSON on the task row and as `kind="context"`
   * label rows in the join table.
   */
  contexts?: string[];
}

export const useCreateTask = () =>
  useCollectionMutation<CreateTaskBody, Task>({
    run: async (body) => {
      const tx = tasksCollection.insert(
        buildOptimisticTask(randomUUID(), {
          title: body.title,
          status: body.status,
          description: body.description,
          priority: body.priority,
          dueDate: body.dueDate ? new Date(body.dueDate) : null,
          startDate: body.startDate ? new Date(body.startDate) : null,
          contexts: body.contexts,
          projectId: body.projectId,
          sectionId: body.sectionId,
        }),
      );
      await tx.isPersisted.promise;
      // id was generated inside the insert — read it back via the transaction.
      return tasksCollection.get(tx.mutations[0].key as string)!;
    },
    errorToast: "Couldn't create task.",
  });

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
    onSuccess: () => refreshTaskCaches(qc, ["agent-tasks"]),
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
    onSuccess: () => refreshTaskCaches(qc, ["sample-inbox"]),
  });
}

export function useClearSampleInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ deleted: number }>("/inbox/sample/clear", {}),
    onSuccess: () => refreshTaskCaches(qc, ["sample-inbox"]),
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
    onSuccess: (_data, taskId) =>
      refreshTaskCaches(qc, ["clarify-history", taskId]),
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

export const useUpdateTask = () =>
  useCollectionMutation<{ taskId: string } & Partial<Task>, Task>({
    run: async ({ taskId, ...patch }) => {
      await tasksCollection.update(taskId, (draft) => {
        Object.assign(draft, patch);
      }).isPersisted.promise;
      return tasksCollection.get(taskId)!;
    },
    errorToast: "Couldn't update task.",
  });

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
      // Server soft-deleted — write the archived row back. writeInsert
      // bypasses onInsert so we don't re-POST. This also promotes the
      // archived state to canonical so it survives action resolution.
      tasksCollection.utils.writeInsert(result.task);
    } else {
      // Hard delete — promote the optimistic delete to canonical;
      // otherwise the task reappears when the action's optimistic
      // state drops on resolution.
      try {
        tasksCollection.utils.writeDelete(taskId);
      } catch {
        /* already gone — fine */
      }
    }
    queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
  },
});

/**
 * Upload one or more files as task attachments. The server writes each
 * file into the task's project workspace under `/uploads/<taskId>/…`
 * and appends a `manual_upload` row to `task.attachments`; the WS
 * `task.updated` broadcast write-throughs the new attachments[] into
 * `tasksCollection` automatically, so no manual cache poke is needed
 * here. Requires the task to have a `projectId` — the route returns
 * 400 otherwise (the UI hides the button in that case).
 */
export function useUploadTaskAttachments() {
  return useMutation({
    mutationFn: async ({
      taskId,
      files,
    }: {
      taskId: string;
      files: File[];
    }): Promise<Task> => {
      const form = new FormData();
      for (const file of files) form.append("files", file, file.name);
      const res = await fetch(`/api/tasks/${taskId}/attachments`, {
        method: "POST",
        credentials: "include",
        body: form,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      return res.json() as Promise<Task>;
    },
  });
}

export const useDeleteTask = () =>
  useCollectionMutation<string, DeleteTaskResult>({
    run: async (taskId) => {
      await deleteTaskAction(taskId).isPersisted.promise;
      // After the action settles, the row is either gone (hard delete) or
      // back in the collection as an archived task (soft delete — the
      // action re-inserted it via writeInsert). Use its presence to
      // distinguish the two outcomes for the caller.
      const stillPresent = tasksCollection.get(taskId);
      return {
        ok: true,
        action: stillPresent ? "archived" : "deleted",
        task: stillPresent ?? undefined,
      };
    },
    errorToast: "Couldn't delete task.",
  });
