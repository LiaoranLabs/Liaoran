import { useState } from "react";
import type { Label, LabelKind, Task } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { toast } from "sonner";
import { api } from "@/api/client";
import { labelsCollection } from "@/collections/labels";
import { tasksCollection } from "@/collections/tasks";
import {
  addToEntityArrayField,
  removeFromEntityArrayField,
  type Snapshot,
} from "@/lib/cache-deltas";
import { createOptimisticMutation } from "@/lib/optimistic-mutation";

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

export function useRenameLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      oldName,
      newName,
    }: {
      oldName: string;
      newName: string;
    }) =>
      api.post<Label>(
        `${labelPath(oldName)}/rename`,
        { name: newName },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["labels"] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
      qc.invalidateQueries({ queryKey: ["task-labels"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}

export const useAddTaskLabel = createOptimisticMutation<
  { labelName: string; taskId: string; kind?: LabelKind },
  unknown,
  { snapshots: Snapshot[] }
>({
  mutationFn: ({ labelName, taskId }) =>
    api.post(`${labelPath(labelName)}/tasks/${taskId}`, {}),
  apply: (qc, { taskId, labelName }) => {
    const snapshots = addToEntityArrayField<Task, { name: string }>(qc, {
      listPredicate: (key) =>
        key[0] === "tasks" && typeof key[1] !== "string",
      detailKey: ["tasks", taskId],
      id: taskId,
      field: "labels",
      item: { name: labelName },
      matchItem: (a, b) => a.name === b.name,
    });
    return { snapshots };
  },
  invalidateOnSettle: [
    ["task-labels"],
    ["labels-with-counts"],
    ["tasks"],
    ["tasks-query"],
  ],
  errorToast: "Couldn't add label.",
});

export const useRemoveTaskLabel = createOptimisticMutation<
  { labelName: string; taskId: string; kind?: LabelKind },
  unknown,
  { snapshots: Snapshot[] }
>({
  mutationFn: ({ labelName, taskId }) =>
    api.delete(`${labelPath(labelName)}/tasks/${taskId}`),
  apply: (qc, { taskId, labelName }) => {
    const snapshots = removeFromEntityArrayField<Task, { name: string }>(qc, {
      listPredicate: (key) =>
        key[0] === "tasks" && typeof key[1] !== "string",
      detailKey: ["tasks", taskId],
      id: taskId,
      field: "labels",
      matchItem: (item) => item.name === labelName,
    });
    return { snapshots };
  },
  invalidateOnSettle: [
    ["task-labels"],
    ["labels-with-counts"],
    ["tasks"],
    ["tasks-query"],
  ],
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
