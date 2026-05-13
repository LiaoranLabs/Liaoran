import { tasksCollection } from "@/collections/tasks";
import { projectsCollection } from "@/collections/projects";
import { queryClient } from "@/query-client";
import type { AgentSummary } from "@/hooks/use-agents";

interface CurrentUser {
  id: string;
  name?: string | null;
}

/**
 * Synchronous ID → display-name resolvers for the agent terminal's
 * tool-call rendering. Tool renderers run as pure functions outside the
 * React tree, so they can't use hooks. Both collections expose a sync
 * `get(id)` against their in-memory live-query cache; agents live in
 * React Query, so we read its cache directly. All three return `null`
 * if the row hasn't been loaded yet — callers should fall back to the
 * shortened ID.
 */

export function getTaskTitle(id: string | null | undefined): string | null {
  if (!id) return null;
  return tasksCollection.get(id)?.title ?? null;
}

export function getProjectName(id: string | null | undefined): string | null {
  if (!id) return null;
  return projectsCollection.get(id)?.name ?? null;
}

export function getAgentName(id: string | null | undefined): string | null {
  if (!id) return null;
  const agents = queryClient.getQueryData<AgentSummary[]>(["agents"]);
  return agents?.find((a) => a.id === id)?.name ?? null;
}

/**
 * Resolve a comment-author token from the task-view tool's text
 * output. The server resolves to a name when it can (agents, +
 * post-fix the workspace owner) and otherwise leaks the raw userId.
 * This is the client-side last-chance fallback: agent ids and the
 * current user's id both get resolved here too, so historical
 * transcripts authored before the server fix still render with a
 * name. Returns the input unchanged if no resolver matches.
 */
export function resolveCommentAuthor(author: string): string {
  if (!author) return author;
  const agentName = getAgentName(author);
  if (agentName) return agentName;
  const me = queryClient.getQueryData<CurrentUser>(["users", "me"]);
  if (me && me.id === author && me.name) return me.name;
  return author;
}
