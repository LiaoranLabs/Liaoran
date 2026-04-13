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

export function useOpenSkillsDir(templateId: string) {
  return useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; path: string }>(
        `/agent-templates/${templateId}/skills/open-dir`,
      ),
  });
}

export function useRefreshTemplateSkills(templateId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.get<{ skills: TemplateSkillEntry[] }>(
        `/agent-templates/${templateId}/skills?refresh=1`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["template-skills", templateId],
      });
    },
  });
}

export function useCopySkillFromTemplate(templateId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { sourceTemplateId: string; skillName: string }) =>
      api.post(`/agent-templates/${templateId}/skills/copy-from`, data),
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
