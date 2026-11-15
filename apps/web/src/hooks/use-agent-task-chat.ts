import { useAgentTaskChat as useShared } from "@liaoran/shared/hooks/use-agent-task-chat";
import { api } from "@/api/client";
import { useProtectedSession } from "@/lib/session-context";
import { assertSpaceWritable, getRequestSpaceId } from "@/lib/space-session";

export function useAgentTaskChat(agentTaskId: string | null | undefined) {
  const session = useProtectedSession();
  const spaceId = getRequestSpaceId();
  const chat = useShared({
    agentTaskId,
    api,
    cacheScope: `${session.user.id}:${spaceId ?? session.user.id}`,
    spaceId: spaceId ?? undefined,
  });
  return {
    ...chat,
    sendMessage: (...args: Parameters<typeof chat.sendMessage>) => {
      assertSpaceWritable();
      return chat.sendMessage(...args);
    },
  };
}
