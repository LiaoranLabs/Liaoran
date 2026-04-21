import type { AgentTask } from "./use-agents";

export const EVENT_QUERY_MAP: Record<string, string[]> = {
  "card.": ["cards"],
  "list.": ["lists"],
  "board.": ["boards"],
  "project.": ["projects", "project-agents"],
  "comment.": ["comments"],
  "agent.": ["agent-tasks", "cards", "lists", "boards", "projects"],
};

export type HydratedAgentStatus = {
  pendingCardIds: Set<string>;
  runningCardIds: Set<string>;
  runningTasks: Array<{ cardId: string; taskId: string; agentId: string }>;
};

export function getInvalidationKeysForWsType(type: string): string[] {
  for (const [prefix, keys] of Object.entries(EVENT_QUERY_MAP)) {
    if (type.startsWith(prefix)) {
      return keys;
    }
  }
  return [];
}

export function buildHydratedAgentStatus(tasks: AgentTask[], visibleCardIds: Iterable<string>): HydratedAgentStatus {
  const visibleCardIdSet = visibleCardIds instanceof Set ? visibleCardIds : new Set(visibleCardIds);
  const latestPendingTasks = new Map<string, AgentTask>();
  const latestRunningTasks = new Map<string, AgentTask>();

  for (const task of tasks) {
    if (!task.cardId || !visibleCardIdSet.has(task.cardId)) {
      continue;
    }
    if (task.status !== "pending" && task.status !== "running") {
      continue;
    }

    const latestTasksForStatus = task.status === "running" ? latestRunningTasks : latestPendingTasks;
    const existingTask = latestTasksForStatus.get(task.cardId);
    if (!existingTask || existingTask.createdAt < task.createdAt) {
      latestTasksForStatus.set(task.cardId, task);
    }
  }

  const pendingCardIds = new Set<string>();
  const runningCardIds = new Set<string>();
  const runningTasks: Array<{ cardId: string; taskId: string; agentId: string }> = [];

  for (const [cardId] of latestPendingTasks) {
    if (!latestRunningTasks.has(cardId)) {
      pendingCardIds.add(cardId);
    }
  }

  for (const [cardId, task] of latestRunningTasks) {
    runningCardIds.add(cardId);
    runningTasks.push({ cardId, taskId: task.id, agentId: task.agentId });
  }

  return { pendingCardIds, runningCardIds, runningTasks };
}
