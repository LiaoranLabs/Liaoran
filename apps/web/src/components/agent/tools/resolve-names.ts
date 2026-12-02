import { getLocalProject, getLocalTask } from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";
import { queryClient } from "@/query-client";
import type { AgentSummary } from "@/hooks/use-agents";

interface CurrentUser {
  id: string;
  name?: string | null;
}

export function getTaskTitle(id: string | null | undefined): string | null {
  if (!id) return null;
  return getLocalTask(localFirstClient, id)?.title ?? null;
}

export function getProjectName(id: string | null | undefined): string | null {
  if (!id) return null;
  return getLocalProject(localFirstClient, id)?.name ?? null;
}

export function getSectionName(id: string | null | undefined): string | null {
  if (!id) return null;
  return localFirstClient.db.getEntityRow("sections", [id])?.title ?? null;
}

export function getAgentName(id: string | null | undefined): string | null {
  if (!id) return null;
  const agents = queryClient.getQueryData<AgentSummary[]>(["agents"]);
  return agents?.find((a) => a.id === id)?.name ?? null;
}
