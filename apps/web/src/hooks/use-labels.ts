import type { Label, Task } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useLabels(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ["labels", { projectId }],
    queryFn: () =>
      api.get<Label[]>(
        projectId
          ? `/labels?projectId=${projectId}`
          : "/labels?projectId=global",
      ),
  });
}

export type LabelWithCount = Label & { taskCount: number };

export function useLabelsWithCounts(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ["labels-with-counts", { projectId }],
    queryFn: () =>
      api.get<LabelWithCount[]>(
        projectId
          ? `/labels/with-counts?projectId=${projectId}`
          : "/labels/with-counts?projectId=global",
      ),
  });
}

export function useLabel(labelId: string | null | undefined) {
  return useQuery({
    queryKey: ["labels", labelId],
    queryFn: () => api.get<Label>(`/labels/${labelId}`),
    enabled: !!labelId,
  });
}

export function useLabelTasks(labelId: string | null | undefined) {
  return useQuery({
    queryKey: ["labels", labelId, "tasks"],
    queryFn: () => api.get<Task[]>(`/labels/${labelId}/tasks`),
    enabled: !!labelId,
  });
}

export function useTaskLabels(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["task-labels", taskId],
    queryFn: () => api.get<Label[]>(`/labels/for-task/${taskId}`),
    enabled: !!taskId,
  });
}

export function useCreateLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      projectId: string | null;
      name: string;
      color?: string;
    }) => api.post<Label>("/labels", body),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["labels", { projectId: vars.projectId }] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
    },
  });
}

export function useDeleteLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string; projectId: string | null }) =>
      api.delete(`/labels/${id}`),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["labels", { projectId: vars.projectId }] });
      qc.invalidateQueries({ queryKey: ["labels-with-counts"] });
      qc.invalidateQueries({ queryKey: ["task-labels"] });
    },
  });
}

export function useAddTaskLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ labelId, taskId }: { labelId: string; taskId: string }) =>
      api.post(`/labels/${labelId}/tasks/${taskId}`, {}),
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: ["task-labels", vars.taskId] }),
  });
}

export function useRemoveTaskLabel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ labelId, taskId }: { labelId: string; taskId: string }) =>
      api.delete(`/labels/${labelId}/tasks/${taskId}`),
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: ["task-labels", vars.taskId] }),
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
