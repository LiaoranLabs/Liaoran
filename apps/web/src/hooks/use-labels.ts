import type { Label, LabelKind } from "@liaoran/shared";
import { createOptimisticAction } from "@tanstack/db";
import { api } from "@/api/client";
import { labelsCollection } from "@/collections/labels";
import { tasksCollection } from "@/collections/tasks";
import { useCollectionMutation } from "@/lib/collection-mutation";

// Read hooks live in @liaoran/shared so web + mobile share the
// CollectionProvider-driven implementation. useLabelTasks and
// useLabelsWithCounts are now client-derived from tasksCollection
// (no more /labels/with-counts or /labels/:name/tasks round-trips).
export {
  useLabels,
  useLabel,
  useTaskLabels,
  useLabelTasks,
  useLabelsWithCounts,
  type LabelWithCount,
} from "@liaoran/shared/hooks/use-labels";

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
  red: "bg-label-red text-label-red-foreground border-label-red-border",
  orange: "bg-label-orange text-label-orange-foreground border-label-orange-border",
  amber: "bg-label-amber text-label-amber-foreground border-label-amber-border",
  yellow: "bg-label-yellow text-label-yellow-foreground border-label-yellow-border",
  green: "bg-label-green text-label-green-foreground border-label-green-border",
  blue: "bg-label-blue text-label-blue-foreground border-label-blue-border",
  violet: "bg-label-violet text-label-violet-foreground border-label-violet-border",
  pink: "bg-label-pink text-label-pink-foreground border-label-pink-border",
  gray: "bg-label-gray text-label-gray-foreground border-label-gray-border",
};

export function getLabelClasses(color: string | null | undefined): string {
  if (!color) return LABEL_COLOR_CLASSES.gray;
  return LABEL_COLOR_CLASSES[color] ?? LABEL_COLOR_CLASSES.gray;
}

export const LABEL_COLOR_OPTIONS = Object.keys(LABEL_COLOR_CLASSES);
