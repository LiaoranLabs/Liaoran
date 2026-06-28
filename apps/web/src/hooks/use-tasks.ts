import {
  ApiError,
  createLocalTask,
  deleteLocalTask,
  extractErrorMessage,
  refreshLocalData,
  syncTaskSnapshot,
  taskMatchesSearch,
  TaskSchema,
  updateLocalTask,
  sortTasksByKeys,
  type ClarifyRow,
  type Task,
  type TaskQueryInput,
  type TaskRecurrence,
  type TaskStatus,
} from "@liaoran/shared";
import {
  type QueryClient,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { localFirstClient } from "@/lib/local-first";
import { queryClient } from "@/query-client";
import { api } from "@/api/client";
import { useLocalMutation } from "@/lib/local-mutation";
import { useTasks, useTask } from "@liaoran/shared/hooks/use-tasks";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useSections } from "@liaoran/shared/hooks/use-sections";

export { useTasks, useTask };

/**
 * Refresh task-related caches after a server-side command outside the
 * local-db SQL op path. Local task reads update through local-db; the
 * remaining React Query keys cover command-side views and agent history.
 */
function refreshTaskCaches(qc: QueryClient, ...extras: QueryKey[]) {
  void refreshLocalData(localFirstClient);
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

function facet(values: Array<string | null | undefined>): TaskQueryFacetValue[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, count]) => ({ value, count }));
}

function buildTaskFacets(tasks: Task[]): NonNullable<TaskQueryResult["facets"]> {
  return {
    statuses: facet(tasks.map((task) => task.status)),
    priorities: facet(tasks.map((task) => task.priority)),
    projects: [],
    labels: facet(
      tasks.flatMap((task) => (task.labels ?? []).filter((label) => label.kind === "label").map((label) => label.name)),
    ).map(({ value, count }) => ({ name: value, color: null, count })),
    contexts: facet(
      tasks.flatMap((task) => [
        ...(task.contexts ?? []),
        ...(task.labels ?? [])
          .filter((label) => label.kind === "context")
          .map((label) => label.name),
      ]),
    ).map(({ value, count }) => ({ name: value, color: null, count })),
    builtIn: [],
  };
}

export function useTaskQuery(input: TaskQueryInput, options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const { data: tasks = [], isLoading, isError } = useTasks({
    kind: input.kind ?? "user",
    includeArchived: input.includeArchived,
  });
  const { data: projects = [] } = useProjects(true);
  const projectIdForSections =
    input.projectIds?.length === 1 ? input.projectIds[0] : null;
  const { data: sections = [] } = useSections(projectIdForSections, {
    includeArchived: true,
  });
  if (!enabled) {
    return { data: undefined, isLoading: false, isError: false };
  }
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const sectionsById = new Map(sections.map((section) => [section.id, section]));
  let filtered = tasks
    .filter((task) => !input.statuses?.length || input.statuses.includes(task.status))
    .filter((task) => !input.priorities?.length || (task.priority != null && input.priorities.includes(task.priority)))
    .filter((task) => !input.projectIds?.length || input.projectIds.includes(task.projectId ?? "none"))
    .filter((task) => !input.labels?.length || input.labels.every((label) => (task.labels ?? []).some((row) => row.name === label)))
    .filter((task) => !input.contexts?.length || input.contexts.every((context) => (task.contexts ?? []).includes(context)))
    .filter((task) => !input.labelName || (task.labels ?? []).some((label) => label.name === input.labelName))
    .filter((task) => !input.contextName || (task.contexts ?? []).includes(input.contextName))
    .filter((task) => !input.search || taskMatchesSearch(task, input.search, { projectsById, sectionsById }));

  filtered = sortTasksByKeys(filtered, input.sort ? [input.sort.replace("-desc", "") as never] : undefined);
  const total = filtered.length;
  const offset = input.offset ?? 0;
  const limit = input.limit ?? total;
  const page = filtered.slice(offset, offset + limit);
  const result: TaskQueryResult = {
    tasks: page,
    total,
    limit,
    offset,
    facets: input.includeFacets ? buildTaskFacets(filtered) : undefined,
  };
  return { data: result, isLoading, isError };
}

interface CaptureTaskInput {
  raw: string;
  id: string;
}

export const useCaptureTask = () =>
  useLocalMutation<string, Task>({
    run: async (raw) => {
      return createLocalTask(localFirstClient, { title: raw });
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
  useLocalMutation<CreateTaskBody, Task>({
    run: async (body) => {
      return createLocalTask(localFirstClient, {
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
        orderNums: body.orderNums,
        recurrence: body.recurrence,
      });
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
// Mutations and agent events invalidate this key; plain task updates should
// not refetch run history.
export function useClarifyHistoryForTask(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["clarify-history", taskId],
    queryFn: () => api.get<ClarifyRow[]>(`/tasks/${taskId}/clarify-history`),
    enabled: !!taskId,
    staleTime: 30_000,
  });
}

export const useUpdateTask = () =>
  useLocalMutation<{ taskId: string } & Partial<Task>, Task>({
    run: async ({ taskId, ...patch }) => {
      return updateLocalTask(localFirstClient, taskId, patch);
    },
    errorToast: "Couldn't update task.",
  });

export interface DeleteTaskResult {
  ok: true;
  action: "archived" | "deleted";
  task?: Task;
}

// Deletes route through the shared local-first action: the SQL op is
// durably queued and the row leaves the local store immediately.

/**
 * Upload one or more files as task attachments. The server writes each
 * file into the task's project workspace when bound, otherwise into
 * the user's workspace under `/uploads/tasks/<taskId>/…`, and appends
 * a `manual_upload` row to `task.attachments`; the returned row is
 * mirrored into the shared local DB on success.
 */
export function useUploadTaskAttachments() {
  const qc = useQueryClient();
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
        const body = await res.json().catch(() => ({}));
        throw new ApiError(
          extractErrorMessage(body, res.status),
          res.status,
          body,
        );
      }
      return res.json() as Promise<Task>;
    },
    onSuccess: async (task) => {
      await syncTaskSnapshot(localFirstClient, TaskSchema.parse(task));
      refreshTaskCaches(qc);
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
    onSuccess: async (task) => {
      await syncTaskSnapshot(localFirstClient, TaskSchema.parse(task));
      refreshTaskCaches(qc);
    },
  });
}

export const useDeleteTask = () =>
  useLocalMutation<string, DeleteTaskResult>({
    run: async (taskId) => {
      return deleteLocalTask(localFirstClient, taskId);
    },
    errorToast: "Couldn't delete task.",
  });
