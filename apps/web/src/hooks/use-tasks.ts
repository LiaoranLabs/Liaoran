import {
  ApiError,
  createLocalTask,
  deleteLocalTask,
  extractErrorMessage,
  getLocalTask,
  refreshLocalData,
  updateLocalTask,
  type Task,
  type TaskQueryInput,
  type TaskRecurrence,
  type TaskStatus,
} from "@liaoran/shared";
import { contextNamesFromLabels } from "@liaoran/shared/util/label-kind";
import { formatTaskStatusFeedback } from "@liaoran/shared/util/task-status-feedback";
import {
  type QueryClient,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { localFirstClient } from "@/lib/local-first";
import { queryClient } from "@/query-client";
import { api, scopedHeaders } from "@/api/client";
import { assertSpaceWritable } from "@/lib/space-session";
import { useLocalMutation } from "@/lib/local-mutation";
import { useI18n } from "@/lib/i18n";
import { filterTaskQueryTasks } from "@/lib/task-query";
import { useTasks, useTask } from "@liaoran/shared/hooks/use-tasks";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useAllSections } from "@liaoran/shared/hooks/use-sections";
import { useAgents } from "@/hooks/use-agents";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { useProtectedSession } from "@/lib/session-context";
import { taskCreateInputForSpace } from "@/lib/task-create-input";

export { useTasks, useTask };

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

function facet(
  values: Array<string | null | undefined>,
): TaskQueryFacetValue[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, count]) => ({ value, count }));
}

function buildTaskFacets(
  tasks: Task[],
): NonNullable<TaskQueryResult["facets"]> {
  return {
    statuses: facet(tasks.map((task) => task.status)),
    priorities: facet(tasks.map((task) => task.priority)),
    projects: [],
    labels: facet(
      tasks.flatMap((task) =>
        (task.labels ?? [])
          .filter((label) => label.kind === "label")
          .map((label) => label.name),
      ),
    ).map(({ value, count }) => ({ name: value, color: null, count })),
    contexts: facet(
      tasks.flatMap((task) => contextNamesFromLabels(task.labels)),
    ).map(({ value, count }) => ({ name: value, color: null, count })),
    builtIn: [],
  };
}

export function useTaskQuery(input: TaskQueryInput) {
  const { isOrganization } = useCurrentSpace();
  const { user } = useProtectedSession();
  const {
    data: tasks = [],
    isLoading,
    isError,
  } = useTasks({
    kind: input.kind ?? "user",
    includeArchived: input.includeArchived,
  });
  const { data: projects = [] } = useProjects(true);
  const { data: sections = [] } = useAllSections({
    includeArchived: true,
  });
  const { data: ownerAgents } = useAgents();
  const filtered = filterTaskQueryTasks(tasks, input, {
    projects,
    sections,
    agents: ownerAgents,
    currentUserId: isOrganization ? user.id : undefined,
  });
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

export interface CreateTaskBody {
  title: string;
  status?: TaskStatus;
  description?: string | null;
  priority?: "low" | "medium" | "high" | "urgent" | null;
  energyLevel?: "low" | "medium" | "high" | null;
  dueDate?: Date | string | null;
  time?: string | null;
  timezone?: string | null;
  startDate?: Date | string | null;
  projectId?: string | null;
  sectionId?: string | null;
  assigneeId?: string | null;
  trigger?: Task["trigger"];
  alarmEnabled?: boolean;
  orderNums?: Record<string, number> | null;

  contexts?: string[];
  labelNames?: string[];
  recurrence?: TaskRecurrence | null;
}

export const useCreateTask = () => {
  const { isOrganization } = useCurrentSpace();
  const { user } = useProtectedSession();
  return useLocalMutation<CreateTaskBody, Task>({
    run: async (body) => {
      return createLocalTask(
        localFirstClient,
        taskCreateInputForSpace(body, isOrganization ? user.id : undefined),
      );
    },
    errorToast: "Couldn't create task.",
  });
};

export function useUpdateTask() {
  const { locale } = useI18n();
  return useLocalMutation<{ taskId: string } & Partial<Task>, Task>({
    run: async ({ taskId, ...patch }) => {
      const previous = patch.status
        ? getLocalTask(localFirstClient, taskId)?.status
        : undefined;
      const task = await updateLocalTask(localFirstClient, taskId, patch);
      if (patch.status) {
        const feedback = formatTaskStatusFeedback(
          locale,
          patch.status,
          previous,
          task,
        );
        if (feedback) {
          toast.success(feedback.message, {
            id: "task-status",
            description: feedback.nextOccurrence,
            duration: feedback.nextOccurrence ? 4000 : 2500,
          });
        }
      }
      return task;
    },
    errorToast: "Couldn't update task.",
  });
}

export interface DeleteTaskResult {
  ok: true;
  action: "archived" | "deleted";
  task?: Task;
}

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
      assertSpaceWritable();
      for (const file of files) form.append("files", file, file.name);
      const res = await fetch(`/api/tasks/${taskId}/attachments`, {
        method: "POST",
        credentials: "include",
        headers: scopedHeaders(),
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
    onSuccess: async () => {
      await refreshLocalData(localFirstClient);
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
    onSuccess: async () => {
      await refreshLocalData(localFirstClient);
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
