import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface AgentTemplate {
  id: string;
  name: string;
  persona: string;
  provider: string;
  model: string;
  systemPrompt: string;
  tools: string[];
  ollamaBaseUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export function useAgentTemplates() {
  return useQuery({
    queryKey: ["agent-templates"],
    queryFn: () => api.get<AgentTemplate[]>("/agent-templates"),
  });
}

export function useCreateAgentTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      name: string;
      persona: string;
      provider?: string;
      model: string;
      systemPrompt?: string;
      tools?: string[];
    }) => api.post<AgentTemplate>("/agent-templates", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agent-templates"] }),
  });
}

export function useUpdateAgentTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      name?: string;
      persona?: string;
      provider?: string;
      model?: string;
      systemPrompt?: string;
      tools?: string[];
    }) => api.patch<AgentTemplate>(`/agent-templates/${id}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agent-templates"] }),
  });
}

export function useDeleteAgentTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/agent-templates/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agent-templates"] }),
  });
}

export function useSaveAgentAsTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { agentId: string; name?: string }) =>
      api.post<AgentTemplate>("/agent-templates/from-agent", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agent-templates"] }),
  });
}

export function useCreateAgentFromTemplate(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { templateId: string; name?: string }) =>
      api.post(`/projects/${projectId}/agents/from-template`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["project-agents"] });
      queryClient.invalidateQueries({ queryKey: ["agents"] });
    },
  });
}
