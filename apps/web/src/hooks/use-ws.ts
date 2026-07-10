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
let hadConnection = false;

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

const TYPE_PREFIX_TO_QUERY_KEYS: Array<[prefix: string, keys: string[]]> = [
  ["task.", ["tasks", "tasks-query", "notifications"]],
  ["project.", ["projects"]],
  ["comment.", ["comments", "notifications"]],
  ["notification.", ["notifications"]],
  [
    "agent.",
    [
      "tasks",
      "tasks-query",
      "agent-tasks",
      "agent-task",
      "liaoran",
      "clarify-history",
      "notifications",
      "review",
    ],
  ],
];

const SYNC_EVENT_PREFIXES = [
  "task.",
  "project.",
  "section.",
  "comment.",
  "notification.",
] as const;

function shouldPullSync(type: string): boolean {
  if (type === "sync.changed") return true;
  return SYNC_EVENT_PREFIXES.some((prefix) => type.startsWith(prefix));
}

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

/** AppShell listens for this event and navigates to /settings/agents. Lets toast
 *  actions deep-link without dragging react-router into a non-component
 *  module. */
const OPEN_AGENT_SETTINGS_EVENT = "liaoran:open-agent-settings";

function isConfigError(error: string): boolean {
  // Heuristic: "Model not found" / "Provider not configured" / "Failed to
  // connect to <provider>" all originate from server-side
  // resolveModel/getProviderOptions failures. They are fixable in
  // the Agents management page.
  const lower = error.toLowerCase();
  return (
    lower.includes("not found") ||
    lower.includes("not configured") ||
    lower.includes("failed to connect")
  );
}

function maybeToastAgentFailure(msg: WsServerMessage) {
  if (msg.type !== "agent.failed") return;
  // Server emits user-friendly text in `error` (provider name, model name,
  // hints to fix). Surface it via toast so the user actually sees the
  // failure instead of staring at a stuck UI.
  const action = isConfigError(msg.error)
    ? {
        label: "Open Agents",
        onClick: () =>
          window.dispatchEvent(new Event(OPEN_AGENT_SETTINGS_EVENT)),
      }
    : undefined;
  toast.error(msg.error, {
    duration: 10000,
    action,
  });
}

function handleMessage(msg: WsServerMessage, queryClient: ReturnType<typeof useQueryClient>) {
  maybeToastAgentFailure(msg);
  if (msg.type === "sync.changed") {
    offlineRuntime.reconcile({ remoteHead: msg.head });
  } else if (shouldPullSync(msg.type)) {
    offlineRuntime.reconcile();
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
          // A live socket is the strongest online signal we have: drain
          // pending SQL ops, and on re-connects pull the ordered oplog to
          // recover changes missed while disconnected.
          if (hadConnection) {
            offlineRuntime.reconcile();
          } else {
            offlineRuntime.notifyWsConnected();
          }
          hadConnection = true;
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
