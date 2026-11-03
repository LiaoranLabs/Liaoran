export interface AgentResolvers {
  getTaskTitle: (id: string | null | undefined) => string | null;
  getProjectName: (id: string | null | undefined) => string | null;
  getAgentName: (id: string | null | undefined) => string | null;
}

let resolvers: AgentResolvers = {
  getTaskTitle: () => null,
  getProjectName: () => null,
  getAgentName: () => null,
};

export function setAgentResolvers(next: Partial<AgentResolvers>): void {
  resolvers = { ...resolvers, ...next };
}

export function getTaskTitle(id: string | null | undefined): string | null {
  return resolvers.getTaskTitle(id);
}

export function getProjectName(id: string | null | undefined): string | null {
  return resolvers.getProjectName(id);
}

export function getAgentName(id: string | null | undefined): string | null {
  return resolvers.getAgentName(id);
}
