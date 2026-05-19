import { useAgentTaskChat as useShared } from "@liaoran/shared/hooks/use-agent-task-chat";

export function useAgentTaskChat(agentTaskId: string | null | undefined) {
  return useShared({ agentTaskId });
}
