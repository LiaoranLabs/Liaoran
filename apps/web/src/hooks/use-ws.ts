import type { List, WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { api } from "@/api/client";
import { fetchActiveAgentTasks } from "./use-agents";
import type { CardWithMembers } from "./use-cards";
import { useAgentLogStore } from "@/stores/agent-logs";
import { useUiStore } from "@/stores/ui";
import { useWsStore } from "@/stores/ws";
import { buildHydratedAgentStatus, getInvalidationKeysForWsType } from "./use-ws.helpers";

let ws: WebSocket | null = null;

// Simple pub/sub for WS message subscribers
type WsSubscriber = (msg: WsServerMessage) => void;
const subscribers = new Set<WsSubscriber>();
let agentStatusMutationSequence = 0;
const latestAgentStatusMutationByCardId = new Map<string, number>();

function recordAgentStatusMutation(cardId: string) {
  agentStatusMutationSequence += 1;
  latestAgentStatusMutationByCardId.set(cardId, agentStatusMutationSequence);
}

async function fetchVisibleBoardCardIds(boardId: string) {
  const includeArchived = useUiStore.getState().showArchived;
  const includeArchivedQuery = includeArchived ? "&includeArchived=true" : "";
  const lists = await api.get<List[]>(`/lists?boardId=${boardId}${includeArchivedQuery}`);
  const cardsByList = await Promise.all(
    lists.map((list) => api.get<CardWithMembers[]>(`/cards?listId=${list.id}${includeArchivedQuery}`)),
  );

  return new Set(cardsByList.flat().map((card) => card.id));
}

async function hydrateBoardAgentStatus(boardId: string) {
  const hydrationStartSequence = agentStatusMutationSequence;
  const [visibleCardIds, activeTasks] = await Promise.all([fetchVisibleBoardCardIds(boardId), fetchActiveAgentTasks()]);
  const preservedCardIds = new Set(
    [...visibleCardIds].filter((cardId) => (latestAgentStatusMutationByCardId.get(cardId) ?? 0) > hydrationStartSequence),
  );
  const hydratedStatus = buildHydratedAgentStatus(activeTasks, visibleCardIds);

  useAgentLogStore.getState().hydrateBoardAgentStatus({
    visibleCardIds,
    pendingCardIds: hydratedStatus.pendingCardIds,
    runningTasks: hydratedStatus.runningTasks,
    preserveCardIds: preservedCardIds,
  });
}

/** Subscribe to raw WS messages. Call the returned cleanup in useEffect. */
export function useWsSubscription(callback: WsSubscriber) {
  useEffect(() => {
    subscribers.add(callback);
    return () => { subscribers.delete(callback); };
  }, [callback]);
}

export function useWsConnection() {
  const queryClient = useQueryClient();
  const currentBoardId = useWsStore((s) => s.currentBoardId);
  const status = useWsStore((s) => s.status);
  const setStatus = useWsStore((s) => s.setStatus);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>();

  const connect = useCallback(() => {
    if (ws?.readyState === WebSocket.OPEN) return;

    setStatus("connecting");
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    ws.onopen = () => {
      setStatus("connected");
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

  useEffect(() => {
    if (!currentBoardId || status !== "connected" || ws?.readyState !== WebSocket.OPEN) {
      return;
    }

    ws.send(JSON.stringify({ type: "join", boardId: currentBoardId }));
    void hydrateBoardAgentStatus(currentBoardId).catch(() => {});
  }, [currentBoardId, status]);
}

const ALL_BOARD_KEYS = ["cards", "lists", "boards", "projects"];

function invalidateByType(type: string, queryClient: ReturnType<typeof useQueryClient>) {
  for (const key of getInvalidationKeysForWsType(type)) {
    queryClient.invalidateQueries({ queryKey: [key] });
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
    recordAgentStatusMutation(msg.cardId);
    useAgentLogStore.getState().markCardPending(msg.cardId);
  } else if (msg.type === "agent.started") {
    recordAgentStatusMutation(msg.cardId);
    useAgentLogStore.getState().markCardRunning(msg.cardId, msg.taskId, msg.agentId);
  } else if (msg.type === "agent.completed") {
    recordAgentStatusMutation(msg.cardId);
    useAgentLogStore.getState().markCardStopped(msg.cardId);
  } else if (msg.type === "agent.failed") {
    recordAgentStatusMutation(msg.cardId);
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
}

export function leaveBoard(boardId: string) {
  useWsStore.getState().setCurrentBoardId(null);
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "leave", boardId }));
  }
}
