import {
  TaskSchema,
  type ClarifyRow,
  type Task,
  type TaskQueryInput,
  type TaskRecurrence,
  type TaskStatus,
} from "@liaoran/shared";
import { buildOptimisticTask } from "@liaoran/shared/util/build-optimistic-task";
import {
  type QueryClient,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createOptimisticAction } from "@tanstack/db";
import { tasksCollection } from "@/collections/tasks";
import { queryClient } from "@/query-client";
import { api } from "@/api/client";
import { randomUUID } from "@/lib/uuid";
import { useCollectionMutation } from "@/lib/collection-mutation";

export { useTasks, useTask } from "@liaoran/shared/hooks/use-tasks";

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
  energyLevel?: "low" | "medium" | "high" | null;
  dueDate?: Date | string | null;
  startDate?: Date | string | null;
  projectId?: string | null;
  sectionId?: string | null;
  orderNum?: number | null;
  orderNums?: Record<string, number> | null;
  /**
   * GTD contexts (`@phone`, `@home`, …). The server normalizes —
   * stripping/re-adding the leading `@` — so callers may pass either
   * form. Persisted both as JSON on the task row and as `kind="context"`
   * label rows in the join table.
   */
  contexts?: string[];
  recurrence?: TaskRecurrence | null;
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
          energyLevel: body.energyLevel,
          dueDate: body.dueDate ? new Date(body.dueDate) : null,
          startDate: body.startDate ? new Date(body.startDate) : null,
          contexts: body.contexts,
          projectId: body.projectId,
          sectionId: body.sectionId,
          orderNum: body.orderNum,
          orderNums: body.orderNums,
          recurrence: body.recurrence,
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

type AskAiVars =
  | string
  | {
      taskId: string;
      triggerCommentId?: string;
    };

function getAskAiTaskId(vars: AskAiVars): string {
  return typeof vars === "string" ? vars : vars.taskId;
}

/** Ask Liaoran to triage a task. Liaoran is never assigned to the
 *  user's task; we queue a Liaoran run and it applies field updates back to the
 *  original. */
export function useAskAI() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: AskAiVars) => {
      const taskId = getAskAiTaskId(vars);
      const triggerCommentId =
        typeof vars === "string" ? undefined : vars.triggerCommentId;
      return api.post<AskAiResult>(`/tasks/${taskId}/ask-ai`, {
        source: "task-detail",
        ...(triggerCommentId ? { triggerCommentId } : {}),
      });
    },
    onSuccess: (_data, vars) => {
      const taskId = getAskAiTaskId(vars);
      refreshTaskCaches(qc, ["clarify-history", taskId]);
    },
  });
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
 * file into the task's project workspace when bound, otherwise into
 * the user's workspace under `/uploads/tasks/<taskId>/…`, and appends
 * a `manual_upload` row to `task.attachments`; the WS `task.updated`
 * broadcast write-throughs the new attachments[] into `tasksCollection`
 * automatically, so no manual cache poke is needed here.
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

export function useDeleteTaskAttachment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskId,
      attachmentId,
    }: {
      taskId: string;
      attachmentId: string;
    }): Promise<Task> =>
      api.delete<Task>(
        `/tasks/${taskId}/attachments/${encodeURIComponent(attachmentId)}`,
      ),
    onSuccess: (task) => {
      tasksCollection.utils.writeUpsert(TaskSchema.parse(task));
      refreshTaskCaches(qc);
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
