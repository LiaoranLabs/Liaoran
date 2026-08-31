import type { WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { clearAccessSession } from "@/lib/access-session";
import { resolveWsAuthDecision } from "@/lib/ws-auth";
import { offlineRuntime } from "@/offline/runtime";
import {
  removeWorkspaceFileSharesFromCache,
  workspaceFileShareKey,
  workspaceFileShareKeyPrefix,
  workspaceFileSharesKey,
} from "./use-workspace-files";

let ws: WebSocket | null = null;

type WsSubscriber = (msg: WsServerMessage) => void;
const subscribers = new Set<WsSubscriber>();

export function useWsSubscription(callback: WsSubscriber) {
  useEffect(() => {
    subscribers.add(callback);
    return () => {
      subscribers.delete(callback);
    };
  }, [callback]);
}

const TYPE_PREFIX_TO_QUERY_KEYS: Array<[prefix: string, keys: string[]]> = [
  ["task.", ["tasks", "tasks-query"]],
  ["project.", ["projects"]],
  ["comment.", ["comments"]],
  ["notification.", ["notifications"]],
  [
    "agent.",
    [
      "tasks",
      "tasks-query",
      "agent-tasks",
      "agent-task",
      "liaoran",
      "notifications",
      "review",
    ],
  ],
];

export function invalidateByType(
  msg: WsServerMessage,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  const { type } = msg;
  if (type === "workspace.files-changed") {
    queryClient.invalidateQueries({ queryKey: ["workspace-files"] });
    queryClient.invalidateQueries({ queryKey: ["workspace-file"] });
    queryClient.invalidateQueries({
      queryKey:
        msg.entryType === "directory"
          ? workspaceFileShareKeyPrefix
          : workspaceFileShareKey(msg.path),
    });
    removeWorkspaceFileSharesFromCache(queryClient, [
      {
        path: msg.path,
        includeDescendants: msg.entryType === "directory",
      },
    ]);
    return;
  }
  if (type === "workspace.file-share-changed") {
    queryClient.invalidateQueries({
      queryKey: msg.path
        ? workspaceFileShareKey(msg.path)
        : workspaceFileShareKeyPrefix,
    });
    queryClient.invalidateQueries({ queryKey: workspaceFileSharesKey });
    return;
  }
  if (type === "sandbox.status-changed") {
    queryClient.invalidateQueries({ queryKey: ["sandbox-list"] });
    queryClient.invalidateQueries({ queryKey: ["sandbox-status"] });
    return;
  }

  for (const [prefix, keys] of TYPE_PREFIX_TO_QUERY_KEYS) {
    if (type.startsWith(prefix)) {
      for (const key of keys) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      return;
    }
  }
}

function maybeToastAgentFailure(msg: WsServerMessage) {
  if (msg.type !== "agent.failed") return;

  toast.error(msg.error, {
    duration: 10000,
  });
}

function handleMessage(
  msg: WsServerMessage,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  maybeToastAgentFailure(msg);
  if (msg.type === "sync.changed") {
    offlineRuntime.reconcile({
      remoteHead: msg.head,
      generation: msg.generation,
    });
  }
  for (const sub of subscribers) {
    try {
      sub(msg);
    } catch {}
  }
  invalidateByType(msg, queryClient);
}

export function useWsConnection() {
  const queryClient = useQueryClient();
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const connecting = useRef(false);
  const active = useRef(false);

  const connect = useCallback(() => {
    if (
      !active.current ||
      connecting.current ||
      ws?.readyState === WebSocket.OPEN ||
      ws?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }

    connecting.current = true;
    void resolveWsAuthDecision()
      .then((decision) => {
        if (!active.current) return;
        if (decision === "stop") return;
        if (decision === "retry") {
          reconnectTimer.current = setTimeout(connect, 5000);
          return;
        }

        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
        ws = socket;

        socket.onopen = () => {
          offlineRuntime.notifyWsConnected();
        };

        socket.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data) as WsServerMessage;
            handleMessage(msg, queryClient);
          } catch {}
        };

        socket.onclose = () => {
          if (ws === socket) {
            ws = null;
          }
          clearAccessSession();
          if (active.current) {
            reconnectTimer.current = setTimeout(connect, 2000);
          }
        };
      })
      .finally(() => {
        connecting.current = false;
      });
  }, [queryClient]);

  useEffect(() => {
    active.current = true;
    connect();
    return () => {
      active.current = false;
      clearTimeout(reconnectTimer.current);
      if (ws) {
        ws.onclose = null;
        ws.close();
        ws = null;
      }
    };
  }, [connect]);
}
