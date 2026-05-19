// Resolvers run as pure functions inside the shared tool-format
// registry — no hooks. Defaults return null; formatter falls back to a
// short id slice.
import { setAgentResolvers } from "@liaoran/shared/agent/tool-format";
import { projectsCollection } from "../collections/projects";
import { tasksCollection } from "../collections/tasks";
import { queryClient } from "../query-client";
import type { AgentSummary } from "./use-agents";

function getTaskTitle(id: string | null | undefined): string | null {
  return id ? (tasksCollection.get(id)?.title ?? null) : null;
}

function getProjectName(id: string | null | undefined): string | null {
  return id ? (projectsCollection.get(id)?.name ?? null) : null;
}

function getAgentName(id: string | null | undefined): string | null {
  if (!id) return null;
  const agents = queryClient.getQueryData<AgentSummary[]>(["agents"]);
  return agents?.find((a) => a.id === id)?.name ?? null;
}

setAgentResolvers({ getTaskTitle, getProjectName, getAgentName });
