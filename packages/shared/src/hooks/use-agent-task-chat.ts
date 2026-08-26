import { useAgentChat } from "@cloudflare/ai-chat/react";
import { useAgent } from "agents/react";
import { useMemo } from "react";

const INERT_AGENT_NAME = "__inert__";




const noopIdentityChange = () => {};

export interface AgentTaskChatAuth {

  token: string;

  host: string;

  protocol: "ws" | "wss";
}

export interface UseAgentTaskChatOptions {
  agentTaskId: string | null | undefined;

  auth?: AgentTaskChatAuth;
}


export function useAgentTaskChat({
  agentTaskId,
  auth,
}: UseAgentTaskChatOptions) {
  const protocol =
    auth?.protocol ??
    (typeof window !== "undefined" &&
    window.location?.protocol === "https:"
      ? "wss"
      : "ws");

  const agent = useAgent({
    agent: "LiaoranTaskAgent",
    name: agentTaskId ?? INERT_AGENT_NAME,
    host: auth?.host,
    protocol,
    query: auth ? { token: auth.token } : undefined,
    enabled: !!agentTaskId,
    onIdentityChange: noopIdentityChange,
  });

  const headers = useMemo<Record<string, string> | undefined>(
    () => (auth ? { Authorization: `Bearer ${auth.token}` } : undefined),
    [auth?.token],
  );

  const chat = useAgentChat({
    agent,
    headers,


    experimental_throttle: 100,
  });


  const readyState: number = agent?.readyState ?? -1;

  return { ...chat, readyState };
}
