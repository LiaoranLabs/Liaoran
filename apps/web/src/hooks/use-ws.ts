import type { WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { clearAccessSession } from "@/lib/access-session";
import { resolveWsAuthDecision } from "@/lib/ws-auth";
import { offlineRuntime } from "@/offline/runtime";

let ws: WebSocket | null = null;
// Broadcasts sent while the socket was down are gone forever — only a
// RE-connect needs the catch-up refetch (the boot fetch covers the
// first connect).

// `agent.log` events are no longer broadcast over the UserData WS — the
// terminal feed connects directly to LiaoranTaskAgent via useAgentChat.
// Only app-wide events (task.updated, comment.created, agent.failed)
// flow through here now.

type WsSubscriber = (msg: WsServerMessage) => void;
const subscribers = new Set<WsSubscriber>();

export function useWsSubscription(callback: WsSubscriber) {
  useEffect(() => {
    subscribers.add(callback);
    return () => { subscribers.delete(callback); };
  }, [callback]);
}

// The bell (["notifications"]) refetches on its own `notification.`
// signal — every server-side notification write emits one — plus the
// `agent.` lifecycle events whose run rows shadow into notifications.
// task./comment. deliberately do NOT touch it: each of those used to
// abort-and-restart a /notifications GET per event during agent runs.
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
  type: string,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  if (type === "workspace.files-changed") {
    queryClient.invalidateQueries({ queryKey: ["workspace-files"] });
    queryClient.invalidateQueries({ queryKey: ["workspace-file"] });
    return;
  }
  if (type === "sandbox.status-changed") {
    // Pushed by the server on the real running↔stopped transitions
    // (revive-on-touch, stop). One event refreshes every status surface.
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
  // Provider/model failures are deployment-managed. Surface the server's
  // message without offering a client-side configuration action.
  toast.error(msg.error, {
    duration: 10000,
  });
}

function handleMessage(msg: WsServerMessage, queryClient: ReturnType<typeof useQueryClient>) {
  maybeToastAgentFailure(msg);
  if (msg.type === "sync.changed") {
    offlineRuntime.reconcile({
      remoteHead: msg.head,
      generation: msg.generation,
    });
  }
  for (const sub of subscribers) {
    try { sub(msg); } catch { /* ignore subscriber errors */ }
  }
  invalidateByType(msg.type, queryClient);
}

export function useWsConnection() {
  const queryClient = useQueryClient();
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
          // UserData immediately sends a head-bearing sync.changed message;
          // it performs catch-up without a blind Pull on every reconnect.
          offlineRuntime.notifyWsConnected();
        };

        socket.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data) as WsServerMessage;
            handleMessage(msg, queryClient);
          } catch {
            // Ignore invalid messages
          }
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
        // Detach onclose before closing: close() fires it asynchronously and
        // the handler schedules a 2s reconnect, so without this an unmount
        // (or a StrictMode remount) leaves an orphaned socket reconnecting
        // after the component is gone.
        ws.onclose = null;
        ws.close();
        ws = null;
      }
    };
  }, [connect]);
}
