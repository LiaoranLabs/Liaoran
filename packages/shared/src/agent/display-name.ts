import type { BotConfig } from "../schemas/index.ts";

export const DEFAULT_LIAORAN_AGENT_NAME = "Liaoran";

/** Persona id marking the workspace's built-in Liaoran agent. */
export const LIAORAN_PERSONA = "liaoran";

export interface AgentDisplayCandidate {
  name?: string | null;
  botConfig?: Pick<BotConfig, "persona"> | null;
}

export function localizeDefaultAgentName<T extends string | null | undefined>(
  name: T,
  localizedLiaoranName: string,
): T | string {
  return name === DEFAULT_LIAORAN_AGENT_NAME ? localizedLiaoranName : name;
}

export function getAgentDisplayName(
  agent: AgentDisplayCandidate | null | undefined,
  localizedLiaoranName: string,
  fallback = "Agent",
): string {
  const name = agent?.name?.trim() ?? "";
  if (
    agent?.botConfig?.persona === LIAORAN_PERSONA &&
    (!name || name === DEFAULT_LIAORAN_AGENT_NAME)
  ) {
    return localizedLiaoranName;
  }
  return name || fallback;
}

// Resolve the name to show for a single agent run: the name stored on the
// run (the agent as it was when the run started) wins, then the live agent
// record, then a caller-supplied fallback (e.g. the run's kind).
export function getAgentRunDisplayName(
  run: { agentName?: string | null },
  agent: AgentDisplayCandidate | null | undefined,
  localizedLiaoranName: string,
  fallback: string,
): string {
  if (run.agentName) {
    return localizeDefaultAgentName(run.agentName, localizedLiaoranName);
  }
  if (agent) {
    return getAgentDisplayName(agent, localizedLiaoranName);
  }
  return fallback;
}
