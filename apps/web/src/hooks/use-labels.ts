import type { Label, LabelKind, Task } from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import { createOptimisticAction, eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { toast } from "sonner";
import { api } from "@/api/client";
import { labelsCollection } from "@/collections/labels";
import { tasksCollection } from "@/collections/tasks";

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
    data: live.data as Label[] | undefined,
    isLoading: live.status === "loading" || live.status === "idle",
    isError: live.status === "error",
    isPending: live.status === "loading",
    isSuccess: live.status === "ready",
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
    data: (labelName ? live.data : undefined) as Label | undefined,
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

export function useCreateLabel() {
  const insert = (data: CreateLabelData) => {
    const now = new Date();
    const optimistic: Label = {
      name: data.name,
      projectId: data.projectId,
      kind: data.kind ?? "label",
      color: data.color ?? null,
      orderNum: null,
      createdAt: now,
      updatedAt: now,
    };
    return labelsCollection.insert(optimistic);
  };

  return {
    mutate: (
      data: CreateLabelData,
      options?: { onSuccess?: (label: Label) => void; onError?: (err: unknown) => void },
    ) => {
      const tx = insert(data);
      tx.isPersisted.promise
        .then(() => {
          const created = labelsCollection.get(data.name);
          if (created && options?.onSuccess) options.onSuccess(created);
        })
        .catch((err) => {
          toast.error("Couldn't create label.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (data: CreateLabelData): Promise<Label> => {
      const tx = insert(data);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't create label.");
        throw err;
      }
      return labelsCollection.get(data.name) as Label;
    },
    isPending: false,
  };
}

interface DeleteLabelVars {
  name: string;
  projectId: string | null;
}

export function useDeleteLabel() {
  return {
    mutate: (
      vars: DeleteLabelVars,
      options?: { onSuccess?: () => void; onError?: (err: unknown) => void },
    ) => {
      const tx = labelsCollection.delete(vars.name);
      tx.isPersisted.promise
        .then(() => options?.onSuccess?.())
        .catch((err) => {
          toast.error("Couldn't delete label.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: DeleteLabelVars) => {
      const tx = labelsCollection.delete(vars.name);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't delete label.");
        throw err;
      }
    },
    isPending: false,
  };
}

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

export function useRenameLabel() {
  return {
    mutate: (
      vars: RenameLabelVars,
      options?: { onSuccess?: () => void; onError?: (err: unknown) => void },
    ) => {
      const tx = renameLabelAction(vars);
      tx.isPersisted.promise
        .then(() => options?.onSuccess?.())
        .catch((err) => {
          toast.error("Couldn't rename label.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: RenameLabelVars) => {
      const tx = renameLabelAction(vars);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't rename label.");
        throw err;
      }
    },
    isPending: false,
  };
}

interface AddTaskLabelVars {
  labelName: string;
  taskId: string;
  kind?: LabelKind;
}

const addTaskLabelAction = createOptimisticAction<AddTaskLabelVars>({
  onMutate: ({ labelName, taskId }) => {
    // Optimistically append to the task's labels array. Minimal shape
    // — the refetch in mutationFn fills in color/orderNum/etc.
    const task = tasksCollection.get(taskId);
    if (!task) return;
    const already = task.labels?.some((l) => l.name === labelName);
    if (already) return;
    const newLabel = labelsCollection.get(labelName);
    const optimisticLabel: Label = newLabel ?? {
      name: labelName,
      projectId: null,
      kind: "label",
      color: null,
      orderNum: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    tasksCollection.update(taskId, (draft) => {
      draft.labels = [...(draft.labels ?? []), optimisticLabel];
    });
  },
  mutationFn: async ({ labelName, taskId }) => {
    await api.post(`/labels/${encodeURIComponent(labelName)}/tasks/${taskId}`, {});
    // Server may have created the label (auto-creates contexts).
    // Refresh both collections to pick up canonical shape.
    await Promise.all([
      tasksCollection.utils.refetch(),
      labelsCollection.utils.refetch(),
    ]);
  },
});

export function useAddTaskLabel() {
  return {
    mutate: (
      vars: AddTaskLabelVars,
      options?: { onSuccess?: () => void; onError?: (err: unknown) => void },
    ) => {
      const tx = addTaskLabelAction(vars);
      tx.isPersisted.promise
        .then(() => options?.onSuccess?.())
        .catch((err) => {
          toast.error("Couldn't add label.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: AddTaskLabelVars) => {
      const tx = addTaskLabelAction(vars);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't add label.");
        throw err;
      }
    },
    isPending: false,
  };
}

interface RemoveTaskLabelVars {
  labelName: string;
  taskId: string;
  kind?: LabelKind;
}

const removeTaskLabelAction = createOptimisticAction<RemoveTaskLabelVars>({
  onMutate: ({ labelName, taskId }) => {
    const task = tasksCollection.get(taskId);
    if (!task?.labels) return;
    tasksCollection.update(taskId, (draft) => {
      draft.labels = (draft.labels ?? []).filter((l) => l.name !== labelName);
    });
  },
  mutationFn: async ({ labelName, taskId }) => {
    await api.delete(`/labels/${encodeURIComponent(labelName)}/tasks/${taskId}`);
    await tasksCollection.utils.refetch();
  },
});

export function useRemoveTaskLabel() {
  return {
    mutate: (
      vars: RemoveTaskLabelVars,
      options?: { onSuccess?: () => void; onError?: (err: unknown) => void },
    ) => {
      const tx = removeTaskLabelAction(vars);
      tx.isPersisted.promise
        .then(() => options?.onSuccess?.())
        .catch((err) => {
          toast.error("Couldn't remove label.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: RemoveTaskLabelVars) => {
      const tx = removeTaskLabelAction(vars);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't remove label.");
        throw err;
      }
    },
    isPending: false,
  };
}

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
