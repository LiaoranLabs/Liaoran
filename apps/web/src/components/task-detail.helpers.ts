import type { BotConfig, TaskStatus } from "@liaoran/shared";

export {
  addContext,
  normalizeContext,
  parseContexts,
  removeContext,
} from "@/lib/task-contexts";

export interface LiaoranAgentCandidate {
  id: string;
  botConfig: BotConfig | null;
}

export function isLiaoranAgent(agent: LiaoranAgentCandidate): boolean {
  return agent.botConfig?.persona === "liaoran";
}

export function findLiaoranAgent<T extends LiaoranAgentCandidate>(
  agents: T[],
): T | undefined {
  return agents.find(isLiaoranAgent);
}

export type TaskStateValue =
  | "inbox"
  | "next"
  | "waiting"
  | "scheduled"
  | "someday"
  | "reference"
  | "done"
  | "archived";

export type TaskPillVariant = TaskStateValue | "in_progress" | "blocked";

export function getTaskStateValue(task: {
  status: TaskStatus;
  dueDate?: unknown;
}): TaskStateValue {
  if (
    task.status === "waiting" ||
    task.status === "someday" ||
    task.status === "reference" ||
    task.status === "done" ||
    task.status === "archived"
  ) {
    return task.status;
  }
  if (task.dueDate) return "scheduled";
  if (task.status === "inbox") return "inbox";
  return "next";
}

export function getTaskPillVariant(task: {
  status: TaskStatus;
  dueDate?: unknown;
}): TaskPillVariant {
  if (task.status === "in_progress") return "in_progress";
  if (task.status === "blocked") return "blocked";
  return getTaskStateValue(task);
}
