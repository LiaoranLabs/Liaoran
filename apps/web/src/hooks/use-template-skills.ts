import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface TemplateSkillEntry {
  name: string;
  description: string;
  whenToUse?: string;
  filename: string;
}

export interface TemplateSkillFull {
  name: string;
  description: string;
  whenToUse?: string;
  content: string;
}

export interface BrowseSkillEntry {
  name: string;
  description: string;
  repo?: string;
}

export function useTemplateSkills(templateId: string) {
  return useQuery({
    queryKey: ["template-skills", templateId],
    queryFn: () =>
      api.get<{ skills: TemplateSkillEntry[] }>(
        `/agent-templates/${templateId}/skills`,
      ),
    enabled: !!templateId,
  });
}

export function useTemplateSkill(templateId: string, name: string) {
  return useQuery({
    queryKey: ["template-skill", templateId, name],
    queryFn: () =>
      api.get<TemplateSkillFull>(
        `/agent-templates/${templateId}/skills/${name}`,
      ),
    enabled: !!templateId && !!name,
  });
}

export function useBrowseSkills(templateId: string) {
  return useMutation({
    mutationFn: (repo: string) =>
      api.post<{ skills: BrowseSkillEntry[] }>(
        `/agent-templates/${templateId}/skills/browse`,
        { repo },
      ),
  });
}

export function useSearchSkills(templateId: string) {
  return useMutation({
    mutationFn: (query: string) =>
      api.post<{ skills: BrowseSkillEntry[] }>(
        `/agent-templates/${templateId}/skills/search`,
        { query },
      ),
  });
}

export function useInstallSkill(templateId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { repo: string; skill: string }) =>
      api.post<TemplateSkillEntry>(
        `/agent-templates/${templateId}/skills/install`,
        data,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["template-skills", templateId],
      });
    },
  });
}

export function useDeleteTemplateSkill(templateId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api.delete(`/agent-templates/${templateId}/skills/${name}`),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["template-skills", templateId],
      });
    },
  });
}
