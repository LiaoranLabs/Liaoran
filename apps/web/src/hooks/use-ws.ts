import type { WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { useAgentLogStore } from "@/stores/agent-logs";

let ws: WebSocket | null = null;

function maybePushAgentLog(msg: WsServerMessage) {
  if (msg.type !== "agent.log") return;
  useAgentLogStore.getState().pushLog(msg.agentTaskId, {
    step: msg.log.step,
    type: msg.log.type,
    toolName: msg.log.toolName,
    args: msg.log.args,
    result: msg.log.result,
    text: msg.log.text,
    timestamp: msg.log.timestamp,
  });
}

type WsSubscriber = (msg: WsServerMessage) => void;
const subscribers = new Set<WsSubscriber>();

export function useWsSubscription(callback: WsSubscriber) {
  useEffect(() => {
    subscribers.add(callback);
    return () => { subscribers.delete(callback); };
  }, [callback]);
}

const TYPE_PREFIX_TO_QUERY_KEYS: Array<[prefix: string, keys: string[]]> = [
  ["task.", ["tasks"]],
  ["project.", ["projects"]],
  ["comment.", ["comments"]],
  ["agent.", ["tasks", "agent-tasks"]],
];

function invalidateByType(type: string, queryClient: ReturnType<typeof useQueryClient>) {
  for (const [prefix, keys] of TYPE_PREFIX_TO_QUERY_KEYS) {
    if (type.startsWith(prefix)) {
      for (const key of keys) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      return;
    }
  }
}

function handleMessage(msg: WsServerMessage, queryClient: ReturnType<typeof useQueryClient>) {
  maybePushAgentLog(msg);
  for (const sub of subscribers) {
    try { sub(msg); } catch { /* ignore subscriber errors */ }
  }
  invalidateByType(msg.type, queryClient);
}

export function useWsConnection() {
  const queryClient = useQueryClient();
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const connect = useCallback(() => {
    if (ws?.readyState === WebSocket.OPEN) return;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as WsServerMessage;
        handleMessage(msg, queryClient);
      } catch {
        // Ignore invalid messages
      }
    };

    ws.onclose = () => {
      reconnectTimer.current = setTimeout(connect, 2000);
    };
  }, [queryClient]);

  useEffect(() => {
    connect();
    return () => {
      clearTimeout(reconnectTimer.current);
      ws?.close();
      ws = null;
    };
  }, [connect]);
}
