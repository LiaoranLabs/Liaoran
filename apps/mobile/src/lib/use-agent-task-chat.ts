import { useAgentTaskChat as useShared } from "@liaoran/shared/hooks/use-agent-task-chat";
import { useMemo } from "react";
import { CLOUD_URL } from "./env";
import { api } from "../api/client";
import { decodeJwtObject } from "../auth/jwt";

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
  const cacheScope = useMemo(() => {
    const payload = accessToken.split(".")[1] ?? accessToken;
    const claims = decodeJwtObject(payload);
    return typeof claims?.sub === "string" ? claims.sub : payload;
  }, [accessToken]);
  return useShared({
    agentTaskId,
    api,
    cacheScope,
    auth: { token: accessToken, ...CLOUD_WS },
  });
}
