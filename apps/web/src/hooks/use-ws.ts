import type { CommentWithAuthor, Task, WsServerMessage } from "@liaoran/shared";
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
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

// Filter pages query under ["tasks-query"] (server-side facet/filter
// results) and the To-review badge under ["liaoran"]. Both depend on
// task/agent state, so any task or agent event must invalidate them
// alongside ["tasks"] — otherwise filter counts stay stale until the
// next user-driven refetch.
const TYPE_PREFIX_TO_QUERY_KEYS: Array<[prefix: string, keys: string[]]> = [
  ["task.", ["tasks", "tasks-query", "liaoran"]],
  ["project.", ["projects"]],
  ["comment.", ["comments"]],
  ["agent.", ["tasks", "tasks-query", "agent-tasks", "liaoran"]],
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

export function applyRealtimeCacheUpdate(
  msg: WsServerMessage,
  queryClient: QueryClient,
) {
  if (msg.type === "task.updated") {
    const patch = msg.task;
    queryClient.setQueryData<Task>(["tasks", patch.id], (old) =>
      old ? { ...old, ...patch } : old,
    );
    queryClient.setQueriesData<Task[]>({ queryKey: ["tasks"] }, (old) => {
      if (!Array.isArray(old)) return old;
      return old.map((task) =>
        task.id === patch.id ? { ...task, ...patch } : task,
      );
    });
    return;
  }

  if (msg.type === "comment.created") {
    const comment = {
      ...msg.comment,
      author: "author" in msg.comment ? msg.comment.author : null,
    } as CommentWithAuthor;
    queryClient.setQueryData<CommentWithAuthor[]>(
      ["comments", { taskId: comment.taskId }],
      (old) => {
        if (!Array.isArray(old)) return [comment];
        const exists = old.some((item) => item.id === comment.id);
        return exists
          ? old.map((item) => (item.id === comment.id ? comment : item))
          : [comment, ...old];
      },
    );
  }
}

/** AppShell listens for this event and navigates to /settings. Lets toast
 *  actions deep-link without dragging react-router into a non-component
 *  module. */
const OPEN_SETTINGS_EVENT = "liaoran:open-settings";

function isConfigError(error: string): boolean {
  // Heuristic: "Model not found" / "Provider not configured" / "Failed to
  // connect to <provider>" all originate from server-side
  // resolveModel/getProviderOptions failures. They are fixable in
  // Settings → Agents.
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
        label: "Open Settings",
        onClick: () =>
          window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT)),
      }
    : undefined;
  toast.error(msg.error, {
    duration: 10000,
    action,
  });
}

function handleMessage(msg: WsServerMessage, queryClient: ReturnType<typeof useQueryClient>) {
  maybePushAgentLog(msg);
  maybeToastAgentFailure(msg);
  applyRealtimeCacheUpdate(msg, queryClient);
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
