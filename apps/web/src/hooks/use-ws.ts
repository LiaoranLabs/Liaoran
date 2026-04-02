import type { WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { useWsStore } from "@/stores/ws";

let ws: WebSocket | null = null;

export function useWsConnection() {
  const queryClient = useQueryClient();
  const { setStatus } = useWsStore();
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>();

  const connect = useCallback(() => {
    if (ws?.readyState === WebSocket.OPEN) return;

    setStatus("connecting");
    ws = new WebSocket(`ws://${window.location.host}/ws`);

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

function handleMessage(
  msg: WsServerMessage,
  queryClient: ReturnType<typeof useQueryClient>
) {
  switch (msg.type) {
    case "card.created":
    case "card.updated":
    case "card.moved":
    case "card.deleted":
      queryClient.invalidateQueries({ queryKey: ["cards"] });
      break;
    case "list.created":
    case "list.updated":
    case "list.deleted":
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      break;
    case "board.updated":
    case "board.deleted":
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      break;
    case "comment.created":
      queryClient.invalidateQueries({ queryKey: ["comments"] });
      break;
    case "notification":
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      break;
  }
}

export function joinBoard(boardId: string) {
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
