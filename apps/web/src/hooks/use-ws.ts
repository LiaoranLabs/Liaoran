import type { WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { useWsStore } from "@/stores/ws";
import { useAgentLogStore } from "@/stores/agent-logs";

let ws: WebSocket | null = null;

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
    case "project.updated":
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      break;
    case "board.created":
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
    case "agent.log": {
      useAgentLogStore.getState().addLog(msg.taskId, msg.log as any);
      // If the agent used a board tool, refresh the relevant data
      const toolName = (msg.log as { toolName?: string })?.toolName ?? "";
      const logType = (msg.log as { type?: string })?.type ?? "";
      if (logType === "tool_end" && (
        toolName.startsWith("card_") ||
        toolName.startsWith("column_") ||
        toolName.startsWith("board_") ||
        toolName.startsWith("project_")
      )) {
        queryClient.invalidateQueries({ queryKey: ["cards"] });
        queryClient.invalidateQueries({ queryKey: ["lists"] });
        queryClient.invalidateQueries({ queryKey: ["boards"] });
        queryClient.invalidateQueries({ queryKey: ["projects"] });
      }
      break;
    }
    case "agent.started":
    case "agent.completed":
    case "agent.failed":
    case "agent.queued":
      queryClient.invalidateQueries({ queryKey: ["agent-tasks"] });
      // Agent may have modified cards/lists/boards — refresh everything
      queryClient.invalidateQueries({ queryKey: ["cards"] });
      queryClient.invalidateQueries({ queryKey: ["lists"] });
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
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
