export interface AgentWriteBody {
  name?: string;
  persona?: string;
  systemPrompt?: string;
  tools?: string[];
}

/**
 * Keep server-projected runtime fields out of agent mutation requests even if
 * a caller passes an AgentSummary-derived object at runtime.
 */
export function pickAgentWriteBody(input: AgentWriteBody): AgentWriteBody {
  return {
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.persona === undefined ? {} : { persona: input.persona }),
    ...(input.systemPrompt === undefined
      ? {}
      : { systemPrompt: input.systemPrompt }),
    ...(input.tools === undefined ? {} : { tools: input.tools }),
  };
}
