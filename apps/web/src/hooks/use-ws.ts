import { applyRealtimeUpdate, type WsServerMessage } from "@liaoran/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { commentsCollection, loadCommentsForTask } from "@/collections/comments";
import { labelsCollection } from "@/collections/labels";
import { projectsCollection } from "@/collections/projects";
import { sectionsCollection } from "@/collections/sections";
import { tasksCollection } from "@/collections/tasks";
import { offlineRuntime } from "@/offline/runtime";

let ws: WebSocket | null = null;
// Broadcasts sent while the socket was down are gone forever — only a
// RE-connect needs the catch-up refetch (the boot fetch covers the
// first connect).
let hadConnection = false;

// `agent.log` events are no longer broadcast over the UserRoom WS — the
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

// Push-driven invalidation: every server-emitted event maps to the React
// Query keys that depend on it. Hook polling is replaced by listening here.
//
//  - ["tasks-query"]: server-side facet/filter results.
//  - ["liaoran"]: To-review badge + inbox header.
//  - ["clarify-history"]: per-task Clarify history panel (key shape ["clarify-history", taskId]).
//  - ["notifications"]: bell list + unread count.
//  - ["agent-task"]: single-agent-task detail (singular key).
//  - ["review"]: review dashboard's last-run query.
const TYPE_PREFIX_TO_QUERY_KEYS: Array<[prefix: string, keys: string[]]> = [
  [
    "task.",
    ["tasks", "tasks-query", "liaoran", "clarify-history", "notifications"],
  ],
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

export function invalidateByType(
  type: string,
  queryClient: ReturnType<typeof useQueryClient>,
  handled: ReadonlySet<string>,
) {
  for (const [prefix, keys] of TYPE_PREFIX_TO_QUERY_KEYS) {
    if (type.startsWith(prefix)) {
      for (const key of keys) {
        if (handled.has(key)) continue;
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
  const handled = applyRealtimeUpdate(msg, {
    queryClient,
    collections: {
      tasks: tasksCollection,
      projects: projectsCollection,
      sections: sectionsCollection,
      labels: labelsCollection,
      comments: commentsCollection,
      loaders: { loadCommentsForTask },
    },
  });
  for (const sub of subscribers) {
    try { sub(msg); } catch { /* ignore subscriber errors */ }
  }
  invalidateByType(msg.type, queryClient, handled);
}

export function useWsConnection() {
  const queryClient = useQueryClient();
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const connect = useCallback(() => {
    if (ws?.readyState === WebSocket.OPEN) return;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    ws.onopen = () => {
      // A live socket is the strongest online signal we have: flush
      // the offline outbox, and on re-connects refetch to recover any
      // broadcasts missed while disconnected.
      offlineRuntime.notifyWsConnected();
      if (hadConnection) offlineRuntime.reconcile();
      hadConnection = true;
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
      reconnectTimer.current = setTimeout(connect, 2000);
    };
  }, [queryClient]);

  useEffect(() => {
    connect();
    return () => {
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
