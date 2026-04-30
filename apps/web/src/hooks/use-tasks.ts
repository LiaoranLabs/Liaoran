import type { Task, TaskStatus } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useTasks(filter?: { status?: TaskStatus; projectId?: string; areaId?: string }) {
  const params = new URLSearchParams();
  if (filter?.status) params.set("status", filter.status);
  if (filter?.projectId) params.set("projectId", filter.projectId);
  if (filter?.areaId) params.set("areaId", filter.areaId);
  const qs = params.toString();
  return useQuery({
    queryKey: ["tasks", filter ?? {}],
    queryFn: () => api.get<Task[]>(`/tasks${qs ? `?${qs}` : ""}`),
  });
}

export function useTask(taskId: string | null | undefined) {
  return useQuery({
    queryKey: ["tasks", taskId],
    queryFn: () => api.get<Task>(`/tasks/${taskId}`),
    enabled: !!taskId,
  });
}

export function useCaptureTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (raw: string) => api.post<Task>("/tasks/capture", { raw }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export interface ProcessInboxResult {
  taskId: string;
  agentTaskId: string;
  coachId: string;
  coachName: string;
}

/** Spin up a meta-task assigned to the GTD Coach and dispatch a run. */
export function useProcessInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ProcessInboxResult>("/inbox/process", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
    },
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, ...body }: { taskId: string } & Partial<Task>) =>
      api.patch<Task>(`/tasks/${taskId}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => api.delete(`/tasks/${taskId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}
