/**
 * Live chat connection to the per-agent_task LiaoranTaskAgent DO.
 *
 * Each agent_task UUID maps to a LiaoranTaskAgent instance with its
 * own Think session. Opening this hook with a fresh agentTaskId
 * connects over WebSocket to /agents/LiaoranTaskAgent/<agentTaskId>;
 * Think replays the persisted message history and streams new chunks
 * as the inference loop progresses.
 *
 * For an unknown / null agentTaskId we still call useAgent / useAgentChat
 * (hooks must be unconditional) but with an inert agent name; the
 * returned stream is empty until the caller passes a real id.
 */
import { useAgentChat } from "@cloudflare/ai-chat/react";
import { useAgent } from "agents/react";

const INERT_AGENT_NAME = "__inert__";

// Stable reference. agents/react passes options through to
// usePartySocket; a fresh function on every render makes that hook
// reconnect, which re-renders us, which makes a new function — infinite
// reconnect loop. Defining it at module scope dodges that.
const noopIdentityChange = () => {
  /* expected — each agent_task is its own DO */
};

export function useAgentTaskChat(agentTaskId: string | null | undefined) {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";

  const agent = useAgent({
    agent: "LiaoranTaskAgent",
    name: agentTaskId ?? INERT_AGENT_NAME,
    protocol,
    onIdentityChange: noopIdentityChange,
  });

  const chat = useAgentChat({
    agent,
    // Default fetch hits /agents/<slug>/<name>/get-messages, which Think
    // auto-serves from DO sqlite. Required for opening a finished run —
    // without the fetch the messages array stays empty until a fresh
    // chunk arrives, which never happens for a completed turn.
    // (Downy passes `null` here because it observes runs live.)
    // High-fan-out tool turns can blow past React's per-fiber update
    // depth without throttling. 100ms matches Downy's main chat tuning.
    experimental_throttle: 100,
  });

  return chat;
}
