import type { WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { useWsStore } from "@/stores/ws";
import { useAgentLogStore } from "@/stores/agent-logs";

let ws: WebSocket | null = null;

// Simple pub/sub for WS message subscribers
type WsSubscriber = (msg: WsServerMessage) => void;
const subscribers = new Set<WsSubscriber>();

/** Subscribe to raw WS messages. Call the returned cleanup in useEffect. */
export function useWsSubscription(callback: WsSubscriber) {
  useEffect(() => {
    subscribers.add(callback);
    return () => { subscribers.delete(callback); };
  }, [callback]);
}

export function useWsConnection() {
  const queryClient = useQueryClient();
  const { setStatus } = useWsStore();
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>();

  const connect = useCallback(() => {
    if (ws?.readyState === WebSocket.OPEN) return;

    setStatus("connecting");
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    ws.onopen = () => {
      setStatus("connected");
      const boardId = useWsStore.getState().currentBoardId;
      if (boardId) {
        ws?.send(JSON.stringify({ type: "join", boardId }));
      }
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as WsServerMessage;
        handleMessage(msg, queryClient);
      } catch {
        // Ignore invalid messages
      }
    };

    ws.onclose = () => {
      setStatus("disconnected");
      reconnectTimer.current = setTimeout(connect, 2000);
    };
  }, [queryClient, setStatus]);

  useEffect(() => {
    connect();
    return () => {
      clearTimeout(reconnectTimer.current);
      ws?.close();
      ws = null;
    };
  }, [connect]);
}

/** Map event type prefix → query keys to invalidate */
const EVENT_QUERY_MAP: Record<string, string[]> = {
  "card.":    ["cards"],
  "list.":    ["lists"],
  "board.":   ["boards"],
  "project.": ["projects"],
  "comment.": ["comments"],
  "notification": ["notifications"],
  "agent.":   ["agent-tasks", "cards", "lists", "boards", "projects"],
};

const ALL_BOARD_KEYS = ["cards", "lists", "boards", "projects"];

function invalidateByType(type: string, queryClient: ReturnType<typeof useQueryClient>) {
  for (const [prefix, keys] of Object.entries(EVENT_QUERY_MAP)) {
    if (type.startsWith(prefix)) {
      for (const key of keys) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      return;
    }
  }
}

function handleMessage(
  msg: WsServerMessage,
  queryClient: ReturnType<typeof useQueryClient>
) {
  // Notify raw subscribers
  for (const sub of subscribers) {
    try { sub(msg); } catch { /* ignore subscriber errors */ }
  }
  // Track agent pending/running state on cards
  if (msg.type === "agent.queued") {
    useAgentLogStore.getState().markCardPending(msg.cardId);
  } else if (msg.type === "agent.started") {
    useAgentLogStore.getState().markCardRunning(msg.cardId);
  } else if (msg.type === "agent.completed") {
    useAgentLogStore.getState().markCardStopped(msg.cardId);
  } else if (msg.type === "agent.failed") {
    useAgentLogStore.getState().markCardFailed(msg.cardId, msg.error, msg.agentId);
  }

  // Handle agent.log specially — store the log entry + invalidate if board tool
  if (msg.type === "agent.log") {
    useAgentLogStore.getState().addLog(msg.taskId, msg.log as any);
    const { type: logType, toolName } = msg.log;
    if (logType === "tool_end" && toolName && /^(card_|column_|board_|project_)/.test(toolName)) {
      for (const key of ALL_BOARD_KEYS) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    }
    return;
  }

  // All other events — look up which queries to invalidate by prefix
  invalidateByType(msg.type, queryClient);
}

export function joinBoard(boardId: string) {
  useAgentLogStore.getState().resetAgentStatus();
  useWsStore.getState().setCurrentBoardId(boardId);
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "join", boardId }));
  }
}

export function leaveBoard(boardId: string) {
  useWsStore.getState().setCurrentBoardId(null);
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "leave", boardId }));
  }
}
