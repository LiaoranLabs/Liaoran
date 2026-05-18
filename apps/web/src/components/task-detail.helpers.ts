import type { BotConfig } from "@liaoran/shared";

export {
  addContext,
  normalizeContext,
  parseContexts,
  removeContext,
} from "@/lib/task-contexts";

export {
  getTaskPillVariant,
  getTaskStateValue,
  type TaskPillVariant,
  type TaskStateValue,
} from "@liaoran/shared/util/task-pill-variant";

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
