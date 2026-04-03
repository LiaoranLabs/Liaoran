import { api } from "@/api/client";
import type { Agent } from "@/hooks/use-agents";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export interface ProjectAgentAssignment {
  id: string;
  projectId: string;
  agentId: string;
  createdAt: string;
  agent: Agent;
}

export function useProjectAgents(projectId: string) {
  return useQuery({
    queryKey: ["project-agents", projectId],
    queryFn: () => api.get<ProjectAgentAssignment[]>(`/projects/${projectId}/agents`),
    enabled: !!projectId,
  });
}

export function useAddProjectAgent(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId }: { agentId: string }) =>
      api.post(`/projects/${projectId}/agents`, { agentId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["project-agents", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
    },
  });
}

export function useRemoveProjectAgent(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => api.delete(`/projects/${projectId}/agents/${agentId}`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["project-agents", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
    },
  });
}
