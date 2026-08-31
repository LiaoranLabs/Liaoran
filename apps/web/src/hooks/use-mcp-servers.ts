import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface McpServerView {
  id: string;
  name: string;
  url: string;
  authUrl: string | null;
  state:
    | "authenticating"
    | "connecting"
    | "connected"
    | "discovering"
    | "ready"
    | "failed";
  instructions: string | null;
  error: string | null;
}

export interface McpToolView {
  serverId: string;
  name: string;
  description?: string;
}

export interface McpStateView {
  servers: McpServerView[];
  tools: McpToolView[];
  prompts: Array<{ serverId: string; name: string; description?: string }>;
  resources: Array<{ serverId: string; uri: string; name?: string }>;
  resourceTemplates: Array<{
    serverId: string;
    uriTemplate: string;
    name?: string;
  }>;
}

export interface AddMcpServerInput {
  name: string;
  url: string;
  headers: Array<{ name: string; value: string }>;
}

export interface AddMcpServerResult {
  id: string;
  state: "ready" | "authenticating";
  authUrl?: string;
}

export function useMcpServers() {
  return useQuery({
    queryKey: ["mcp-servers"],
    queryFn: () => api.get<McpStateView>("/ai/mcp-servers"),
  });
}

export function useAddMcpServer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AddMcpServerInput) =>
      api.post<AddMcpServerResult>("/ai/mcp-servers", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mcp-servers"] }),
  });
}

export function useRefreshMcpServer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (serverId: string) =>
      api.post<{ ok: boolean; error?: string }>(
        `/ai/mcp-servers/${serverId}/refresh`,
        {},
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mcp-servers"] }),
  });
}

export function useDeleteMcpServer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (serverId: string) =>
      api.delete<{ ok: boolean }>(`/ai/mcp-servers/${serverId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mcp-servers"] }),
  });
}
