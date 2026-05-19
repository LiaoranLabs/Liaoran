import { useAgentChat } from "@cloudflare/ai-chat/react";
import { useAgent } from "agents/react";
import { useMemo } from "react";

const INERT_AGENT_NAME = "__inert__";

// agents/react forwards options to usePartySocket; a fresh function on
// every render would trigger an infinite reconnect loop. Module scope
// keeps the reference stable.
const noopIdentityChange = () => {};

export interface AgentTaskChatAuth {
  /** Bearer for the WS upgrade query (`?token=…`) + HTTP fetches. */
  token: string;
  /** Cloud worker host without scheme — e.g. "liaoran.com". */
  host: string;
  /** ws for local dev, wss for prod. */
  protocol: "ws" | "wss";
}

export interface UseAgentTaskChatOptions {
  agentTaskId: string | null | undefined;
  /**
   * Omit → cookie auth + `window.location` host (web).
   * Supply → bearer rides as `?token=…` on the WS URL and as
   * `Authorization` on HTTP fetches (mobile).
   *
   * Bearer callers must gate rendering on the bearer being known:
   * useAgentChat caches its first /get-messages promise by chat-id,
   * so firing the fetch before headers exist caches a 401 forever.
   */
  auth?: AgentTaskChatAuth;
}

/**
 * Live chat connection to the per-agent_task LiaoranTaskAgent DO.
 *
 * For null / unknown agentTaskId we still call useAgent / useAgentChat
 * (rules of hooks) with an inert agent name; the returned stream stays
 * empty until a real id arrives.
 */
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
    // High-fan-out tool turns can blow past React's per-fiber update
    // depth without throttling. 100ms matches Downy's main chat tuning.
    experimental_throttle: 100,
  });

  // 0=CONNECTING, 1=OPEN, 2=CLOSING, 3=CLOSED, -1=unknown.
  const readyState: number = agent?.readyState ?? -1;

  return { ...chat, readyState };
}
