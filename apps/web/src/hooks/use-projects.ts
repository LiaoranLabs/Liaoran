import type { Project } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

type ProjectWithRole = Project & { role: string };

export function useProjects(includeArchived = false) {
  return useQuery({
    queryKey: ["projects", { includeArchived }],
    queryFn: () => api.get<ProjectWithRole[]>(`/projects${includeArchived ? "?includeArchived=true" : ""}`),
  });
}

export function useProject(projectId: string) {
  return useQuery({
    queryKey: ["projects", projectId],
    queryFn: () => api.get<ProjectWithRole>(`/projects/${projectId}`),
    enabled: !!projectId,
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      name: string;
      workspacePath: string;
      agentTemplateIds?: Array<{
        id: string;
        name?: string;
        persona?: string;
        provider?: string;
        model?: string;
        systemPrompt?: string;
        tools?: string[];
      }>;
    }) => api.post<Project>("/projects", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
}

export function useUpdateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      projectId,
      ...data
    }: {
      projectId: string;
      name?: string;
      description?: string | null;
      backgroundUrl?: string | null;
      pmAgentId?: string | null;
      workspacePath?: string | null;
      archived?: boolean;
    }) => api.patch<Project>(`/projects/${projectId}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => api.delete(`/projects/${projectId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
}
