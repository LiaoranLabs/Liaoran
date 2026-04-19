import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface ProjectWorkspace {
  id: string;
  projectId: string;
  name: string;
  path: string;
  isDefault: number;
  createdAt: string;
}

export function useProjectWorkspaces(projectId: string) {
  return useQuery({
    queryKey: ["project-workspaces", projectId],
    queryFn: () => api.get<ProjectWorkspace[]>(`/workspaces/${projectId}`),
    enabled: !!projectId,
  });
}

export function useCreateWorkspace(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; path: string; isDefault?: boolean }) =>
      api.post<ProjectWorkspace>(`/workspaces/${projectId}`, data),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["project-workspaces", projectId] }),
  });
}

export function useUpdateWorkspace(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      workspaceId,
      ...data
    }: {
      workspaceId: string;
      name?: string;
      path?: string;
      isDefault?: boolean;
    }) => api.patch<ProjectWorkspace>(`/workspaces/${projectId}/${workspaceId}`, data),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["project-workspaces", projectId] }),
  });
}

export function useDeleteWorkspace(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (workspaceId: string) =>
      api.delete(`/workspaces/${projectId}/${workspaceId}`),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["project-workspaces", projectId] }),
  });
}

export function useOpenWorkspaceDir(projectId: string) {
  return useMutation({
    mutationFn: (workspaceId: string) =>
      api.post<{ ok: boolean; path: string }>(
        `/workspaces/${projectId}/${workspaceId}/open-dir`,
      ),
  });
}
