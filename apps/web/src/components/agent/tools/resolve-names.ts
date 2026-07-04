import { getLocalProject, getLocalTask } from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";
import { queryClient } from "@/query-client";
import type { AgentSummary } from "@/hooks/use-agents";

interface CurrentUser {
  id: string;
  name?: string | null;
}

/**
 * Synchronous ID → display-name resolvers for the agent terminal's
 * tool-call rendering. Tool renderers run as pure functions outside the
 * React tree, so they can't use hooks. Tasks/projects read from the
 * shared local DB; agents live in React Query, so we read its cache
 * directly. All three return `null` if the row hasn't been loaded yet,
 * and callers should fall back to the shortened ID.
 */

export function getTaskTitle(id: string | null | undefined): string | null {
  if (!id) return null;
  return getLocalTask(localFirstClient, id)?.title ?? null;
}

export function getProjectName(id: string | null | undefined): string | null {
  if (!id) return null;
  return getLocalProject(localFirstClient, id)?.name ?? null;
}

export function getAgentName(id: string | null | undefined): string | null {
  if (!id) return null;
  const agents = queryClient.getQueryData<AgentSummary[]>(["agents"]);
  return agents?.find((a) => a.id === id)?.name ?? null;
}

