import type { Label, LabelKind, Task } from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import { createOptimisticAction, eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { api } from "@/api/client";
import { labelsCollection } from "@/collections/labels";
import { tasksCollection } from "@/collections/tasks";
import { useCollectionMutation } from "@/lib/collection-mutation";

function labelsPath(base: string, projectId: string | null | undefined, kind: LabelKind) {
  const params = new URLSearchParams();
  if (projectId === null) params.set("projectId", "global");
  else if (projectId) params.set("projectId", projectId);
  params.set("kind", kind);
  return `${base}?${params.toString()}`;
}

export function useLabels(
  projectId: string | null | undefined,
  kind: LabelKind = "label",
) {
  const live = useLiveQuery(
    (q) => {
      let chain = q
        .from({ labels: labelsCollection })
        .where(({ labels }) => eq(labels.kind, kind));
      // projectId === null → caller wants ONLY global labels
      // projectId === undefined → caller wants all labels regardless of project
      // projectId === "<id>" → caller wants labels for that project
      if (projectId === null) {
        chain = chain.where(({ labels }) => eq(labels.projectId, null));
      } else if (projectId !== undefined) {
        chain = chain.where(({ labels }) => eq(labels.projectId, projectId));
      }
      return chain;
    },
    [projectId, kind],
  );

  return {
    data: live.data,
    isLoading: live.status === "loading" || live.status === "idle",
    isError: live.status === "error",
  };
}

export type LabelWithCount = Label & { taskCount: number };

// Stays on TanStack Query — server-side aggregation (task counts per label).
export function useLabelsWithCounts(
  projectId: string | null | undefined,
  kind: LabelKind = "label",
) {
  return useQuery({
    queryKey: ["labels-with-counts", { projectId, kind }],
    queryFn: () =>
      api.get<LabelWithCount[]>(
        labelsPath("/labels/with-counts", projectId, kind),
      ),
  });
}

function labelPath(name: string): string {
  return `/labels/${encodeURIComponent(name)}`;
}

export function useLabel(labelName: string | null | undefined) {
  const live = useLiveQuery(
    (q) =>
      q
        .from({ labels: labelsCollection })
        .where(({ labels }) => eq(labels.name, labelName ?? "__none__"))
        .findOne(),
    [labelName],
  );

  return {
    data: labelName ? live.data : undefined,
    isLoading: !!labelName && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

// Stays on TanStack Query — server-side join (tasks with this label).
export function useLabelTasks(labelName: string | null | undefined) {
  return useQuery({
    queryKey: ["labels", labelName, "tasks"],
    queryFn: () => api.get<Task[]>(`${labelPath(labelName as string)}/tasks`),
    enabled: !!labelName,
  });
}

export function useTaskLabels(
  taskId: string | null | undefined,
  kind: LabelKind = "label",
) {
  const live = useLiveQuery(
    (q) =>
      q
        .from({ tasks: tasksCollection })
        .where(({ tasks }) => eq(tasks.id, taskId ?? "__none__"))
        .findOne(),
    [taskId],
  );

  // Derive the filtered labels array from the task row.
  const task = taskId ? live.data : undefined;
  const labels = task?.labels?.filter((l) => l.kind === kind) ?? [];

  return {
    data: taskId ? (labels as Label[]) : undefined,
    isLoading: !!taskId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

interface CreateLabelData {
  projectId: string | null;
  kind?: LabelKind;
  name: string;
  color?: string;
}

export const useCreateLabel = () =>
  useCollectionMutation<CreateLabelData, Label>({
    run: async (data) => {
      const now = new Date();
      await labelsCollection.insert({
        name: data.name,
        projectId: data.projectId,
        kind: data.kind ?? "label",
        color: data.color ?? null,
        orderNum: null,
        createdAt: now,
        updatedAt: now,
      }).isPersisted.promise;
      return labelsCollection.get(data.name)!;
    },
    errorToast: "Couldn't create label.",
  });

interface DeleteLabelVars {
  name: string;
  projectId: string | null;
}

export const useDeleteLabel = () =>
  useCollectionMutation<DeleteLabelVars>({
    run: async (vars) => {
      await labelsCollection.delete(vars.name).isPersisted.promise;
    },
    errorToast: "Couldn't delete label.",
  });

interface RenameLabelVars {
  oldName: string;
  newName: string;
}

const renameLabelAction = createOptimisticAction<RenameLabelVars>({
  onMutate: ({ oldName, newName }) => {
    // Primary-key change: delete-then-insert under the new key.
    const existing = labelsCollection.get(oldName);
    if (!existing) return;
    labelsCollection.delete(oldName);
    labelsCollection.insert({ ...existing, name: newName, updatedAt: new Date() });
  },
  mutationFn: async ({ oldName, newName }) => {
    await api.post<Label>(`/labels/${encodeURIComponent(oldName)}/rename`, {
      name: newName,
    });
    // Renamed label name propagates into Task.labels arrays — refresh
    // tasksCollection so views show the new label name.
    await Promise.all([
      labelsCollection.utils.refetch(),
      tasksCollection.utils.refetch(),
    ]);
  },
});

export const useRenameLabel = () =>
  useCollectionMutation<RenameLabelVars>({
    run: async (vars) => {
      await renameLabelAction(vars).isPersisted.promise;
    },
    errorToast: "Couldn't rename label.",
  });

interface AddTaskLabelVars {
  labelName: string;
  taskId: string;
  kind?: LabelKind;
}

// Attach/detach go through `tasksCollection.utils.writeUpsert` rather
// than `tasksCollection.update` — the latter queues a `PATCH /tasks/:id`
// whose body schema strips `labels`, and the server's no-label
// response then clobbers the optimistic state and the chip disappears.
// writeUpsert writes directly to the synced store; the
// `POST /labels/:name/tasks/:taskId` endpoint persists the relationship
// canonically.
async function attachLabelAndRefresh({
  labelName,
  taskId,
  kind,
}: AddTaskLabelVars) {
  const task = tasksCollection.get(taskId);
  if (!task) return;
  if (task.labels?.some((l) => l.name === labelName)) return;
  const existingLabel = labelsCollection.get(labelName);
  const optimisticLabel: Label = existingLabel ?? {
    name: labelName,
    projectId: null,
    kind: kind ?? "label",
    color: null,
    orderNum: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  tasksCollection.utils.writeUpsert({
    ...task,
    labels: [...(task.labels ?? []), optimisticLabel],
  });
  await api.post(
    `/labels/${encodeURIComponent(labelName)}/tasks/${taskId}`,
    {},
  );
  // Only tasksCollection changed — the label row itself was already
  // ensured by useCreateLabel before this fires.
  await tasksCollection.utils.refetch();
}

async function detachLabelAndRefresh({
  labelName,
  taskId,
}: RemoveTaskLabelVars) {
  const task = tasksCollection.get(taskId);
  if (task?.labels) {
    tasksCollection.utils.writeUpsert({
      ...task,
      labels: task.labels.filter((l) => l.name !== labelName),
    });
  }
  await api.delete(
    `/labels/${encodeURIComponent(labelName)}/tasks/${taskId}`,
  );
  await tasksCollection.utils.refetch();
}

export const useAddTaskLabel = () =>
  useCollectionMutation<AddTaskLabelVars>({
    run: attachLabelAndRefresh,
    errorToast: "Couldn't add label.",
  });

interface RemoveTaskLabelVars {
  labelName: string;
  taskId: string;
  kind?: LabelKind;
}

export const useRemoveTaskLabel = () =>
  useCollectionMutation<RemoveTaskLabelVars>({
    run: detachLabelAndRefresh,
    errorToast: "Couldn't remove label.",
  });

const LABEL_COLOR_CLASSES: Record<string, string> = {
  red: "bg-red-500/15 text-red-400 border-red-500/30",
  orange: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  amber: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  yellow: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
  green: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  blue: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  violet: "bg-violet-500/15 text-violet-400 border-violet-500/30",
  pink: "bg-pink-500/15 text-pink-400 border-pink-500/30",
  gray: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
};

export function getLabelClasses(color: string | null | undefined): string {
  if (!color) return LABEL_COLOR_CLASSES.gray;
  return LABEL_COLOR_CLASSES[color] ?? LABEL_COLOR_CLASSES.gray;
}

export const LABEL_COLOR_OPTIONS = Object.keys(LABEL_COLOR_CLASSES);
