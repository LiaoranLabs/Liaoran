import { useAgentTaskChat as useShared } from "@liaoran/shared/hooks/use-agent-task-chat";
import { useMemo } from "react";
import { CLOUD_URL } from "./env";
import { useSpaceApi } from "./space-api";
import { decodeJwtObject } from "../auth/jwt";
import { organizationSpaceId, useSpaceSnapshot } from "../stores/space-store";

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
  const snapshot = useSpaceSnapshot();
  const { space } = snapshot;
  const api = useSpaceApi();
  const cacheScope = useMemo(() => {
    const payload = accessToken.split(".")[1] ?? accessToken;
    const claims = decodeJwtObject(payload);
    return `${typeof claims?.sub === "string" ? claims.sub : payload}:${space?.id ?? "personal"}`;
  }, [accessToken, space?.id]);
  return useShared({
    agentTaskId,
    api,
    cacheScope,
    auth: {
      token: accessToken,
      spaceId: organizationSpaceId(snapshot),
      ...CLOUD_WS,
    },
  });
}
