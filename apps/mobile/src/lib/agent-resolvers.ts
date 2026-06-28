// Resolvers run as pure functions inside the shared tool-format
// registry — no hooks. Defaults return null; formatter falls back to a
// short id slice.
import { setAgentResolvers } from "@liaoran/shared/agent/tool-format";
import { getLocalProject, getLocalTask } from "@liaoran/shared";
import { queryClient } from "../query-client";
import type { AgentSummary } from "./use-agents";
import { localFirstClient } from "./local-first";

function getTaskTitle(id: string | null | undefined): string | null {
  return id ? (getLocalTask(localFirstClient, id)?.title ?? null) : null;
}

function getProjectName(id: string | null | undefined): string | null {
  return id ? (getLocalProject(localFirstClient, id)?.name ?? null) : null;
}

function getAgentName(id: string | null | undefined): string | null {
  if (!id) return null;
  const agents = queryClient.getQueryData<AgentSummary[]>(["agents"]);
  return agents?.find((a) => a.id === id)?.name ?? null;
}

setAgentResolvers({ getTaskTitle, getProjectName, getAgentName });
