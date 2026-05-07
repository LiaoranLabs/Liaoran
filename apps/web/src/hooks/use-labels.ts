import type { Label, LabelKind, Task } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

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
  return useQuery({
    queryKey: ["labels", { projectId, kind }],
    queryFn: () => api.get<Label[]>(labelsPath("/labels", projectId, kind)),
  });
}

export type LabelWithCount = Label & { taskCount: number };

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
  return useQuery({
    queryKey: ["labels", labelName],
    queryFn: () => api.get<Label>(labelPath(labelName as string)),
    enabled: !!labelName,
  });
}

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
  return useQuery({
    queryKey: ["task-labels", taskId, kind],
    queryFn: () => api.get<Label[]>(`/labels/for-task/${taskId}?kind=${kind}`),
    enabled: !!taskId,
  });
}

export function useCreateLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      projectId: string | null;
      kind?: LabelKind;
      name: string;
      color?: string;
    }) => api.post<Label>("/labels", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["labels"] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}

export function useDeleteLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name }: { name: string; projectId: string | null }) =>
      api.delete(labelPath(name)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["labels"] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
      qc.invalidateQueries({ queryKey: ["task-labels"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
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

export function useAddTaskLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      labelName,
      taskId,
    }: {
      labelName: string;
      taskId: string;
      kind?: LabelKind;
    }) =>
      api.post(`${labelPath(labelName)}/tasks/${taskId}`, {}),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["task-labels", vars.taskId] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      // Both label and context kinds change fields embedded in the task
      // row (task.labels for "label", task.contexts for "context"), so
      // the main task list must refresh either way.
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useRemoveTaskLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      labelName,
      taskId,
    }: {
      labelName: string;
      taskId: string;
      kind?: LabelKind;
    }) =>
      api.delete(`${labelPath(labelName)}/tasks/${taskId}`),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["task-labels", vars.taskId] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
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
