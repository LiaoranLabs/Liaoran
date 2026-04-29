import type { BotConfig } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface ProjectAgentAssignment {
  id: string | null;
  projectId: string;
  agentId: string;
  createdAt: string | null;
  agent: {
    id: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    botConfig: BotConfig | null;
  };
}

export function useProjectAgents(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ["project-agents", projectId],
    queryFn: () =>
      api.get<ProjectAgentAssignment[]>(`/projects/${projectId}/agents`),
    enabled: !!projectId,
  });
}

export function useAttachProjectAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) =>
      api.put(`/projects/${projectId}/agents/${agentId}`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["project-agents", projectId] });
    },
  });
}

export function useRemoveProjectAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) =>
      api.delete(`/projects/${projectId}/agents/${agentId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["project-agents", projectId] });
    },
  });
}
