import type { BotConfig } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface AgentSummary {
  id: string;
  name: string;
  email: string;
  botConfig: BotConfig | null;
}

export function useAgents() {
  return useQuery({
    queryKey: ["agents"],
    queryFn: () => api.get<AgentSummary[]>("/agents"),
  });
}

export function useUpdateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      ...body
    }: {
      agentId: string;
      name?: string;
      provider?: BotConfig["provider"];
      model?: string;
      defaultWorkspacePath?: string | null;
    }) => api.patch<AgentSummary>(`/agents/${agentId}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
}
