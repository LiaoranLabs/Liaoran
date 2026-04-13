import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface AgentMemoryEntry {
  filename: string;
  name: string;
  description: string;
  type: "project" | "feedback" | "reference" | "context";
  createdAt: string;
  updatedAt: string;
}

export interface AgentMemoryFull extends AgentMemoryEntry {
  content: string;
}

export function useAgentMemories(agentId: string, projectId?: string) {
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useQuery({
    queryKey: ["agent-memories", agentId, projectId],
    queryFn: () =>
      api.get<{ memories: AgentMemoryEntry[] }>(
        `/agents/${agentId}/memories${qs}`
      ),
    enabled: !!agentId,
  });
}

export function useAgentMemory(
  agentId: string,
  filename: string,
  projectId?: string
) {
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useQuery({
    queryKey: ["agent-memory", agentId, filename],
    queryFn: () =>
      api.get<AgentMemoryFull>(
        `/agents/${agentId}/memories/${filename}${qs}`
      ),
    enabled: !!agentId && !!filename,
  });
}

export function useCreateAgentMemory(agentId: string, projectId?: string) {
  const queryClient = useQueryClient();
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useMutation({
    mutationFn: (data: {
      name: string;
      description: string;
      type: string;
      content: string;
    }) => api.post<AgentMemoryFull>(`/agents/${agentId}/memories${qs}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agent-memories", agentId],
      });
    },
  });
}

export function useUpdateAgentMemory(agentId: string, projectId?: string) {
  const queryClient = useQueryClient();
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useMutation({
    mutationFn: ({
      filename,
      ...data
    }: {
      filename: string;
      name: string;
      description: string;
      type: string;
      content: string;
    }) =>
      api.put<AgentMemoryFull>(
        `/agents/${agentId}/memories/${filename}${qs}`,
        data
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agent-memories", agentId],
      });
    },
  });
}

export function useOpenAgentMemoryDir(agentId: string, projectId?: string) {
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; path: string }>(
        `/agents/${agentId}/memories/open-dir${qs}`,
      ),
  });
}

export function useRefreshAgentMemories(agentId: string, projectId?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => Promise.resolve(),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agent-memories", agentId],
      });
    },
  });
}

export function useDeleteAgentMemory(agentId: string, projectId?: string) {
  const queryClient = useQueryClient();
  const qs = projectId ? `?projectId=${projectId}` : "";
  return useMutation({
    mutationFn: (filename: string) =>
      api.delete(`/agents/${agentId}/memories/${filename}${qs}`),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agent-memories", agentId],
      });
    },
  });
}
