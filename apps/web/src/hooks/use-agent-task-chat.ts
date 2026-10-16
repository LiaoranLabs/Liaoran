import { useAgentTaskChat as useShared } from "@liaoran/shared/hooks/use-agent-task-chat";
import { api } from "@/api/client";
import { useProtectedSession } from "@/lib/session-context";

export function useAgentTaskChat(agentTaskId: string | null | undefined) {
  const session = useProtectedSession();
  return useShared({
    agentTaskId,
    api,
    cacheScope: session.user.id,
  });
}
