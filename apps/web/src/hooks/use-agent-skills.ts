import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface AgentSkillEntry {
  name: string;
  description: string;
  whenToUse?: string;
  filename: string;
}

export interface AgentSkillFull extends AgentSkillEntry {
  content: string;
  hasCompanionFiles: boolean;
  companionFiles: string[];
}

export function useAgentSkills(agentId: string, projectId?: string) {
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useQuery({
    queryKey: ["agent-skills", agentId, projectId],
    queryFn: () =>
      api.get<{ skills: AgentSkillEntry[] }>(
        `/agents/${agentId}/skills${qs}`
      ),
    enabled: !!agentId,
  });
}

export function useAgentSkill(
  agentId: string,
  name: string,
  projectId?: string
) {
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useQuery({
    queryKey: ["agent-skill", agentId, name],
    queryFn: () =>
      api.get<AgentSkillFull>(
        `/agents/${agentId}/skills/${encodeURIComponent(name)}${qs}`
      ),
    enabled: !!agentId && !!name,
  });
}

export function useOpenAgentSkillsDir(agentId: string, projectId?: string) {
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; path: string }>(
        `/agents/${agentId}/skills/open-dir${qs}`,
      ),
  });
}

export function useRefreshAgentSkills(agentId: string, projectId?: string) {
  const queryClient = useQueryClient();
  const qs = projectId ? `?projectId=${projectId}&refresh=1` : "?refresh=1";
  return useMutation({
    mutationFn: () =>
      api.get<{ skills: AgentSkillEntry[] }>(
        `/agents/${agentId}/skills${qs}`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agent-skills", agentId],
      });
    },
  });
}

export function useDeleteAgentSkill(agentId: string, projectId?: string) {
  const queryClient = useQueryClient();
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useMutation({
    mutationFn: (name: string) =>
      api.delete(`/agents/${agentId}/skills/${encodeURIComponent(name)}${qs}`),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agent-skills", agentId],
      });
    },
  });
}
