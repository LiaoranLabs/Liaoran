// Only call once `accessToken` is known: useAgentChat caches its first
// /get-messages promise by chat-id, so a fetch fired before headers
// exist caches a 401 forever. The terminal route gates rendering on it.
import { useAgentTaskChat as useShared } from "@liaoran/shared/hooks/use-agent-task-chat";
import { CLOUD_URL } from "./env";

const CLOUD_WS = (() => {
  try {
    const url = new URL(CLOUD_URL);
    return {
      host: url.host,
      protocol: (url.protocol === "https:" ? "wss" : "ws") as "ws" | "wss",
    };
  } catch {
    return { host: "localhost:8787", protocol: "ws" as const };
  }
})();

export function useAgentTaskChat(
  agentTaskId: string | null | undefined,
  accessToken: string,
) {
  return useShared({
    agentTaskId,
    auth: { token: accessToken, ...CLOUD_WS },
  });
}
