import type { CommentWithAuthor, WsServerMessage } from "@liaoran/shared";
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { commentsCollection } from "@/collections/comments";
import { tasksCollection } from "@/collections/tasks";

let ws: WebSocket | null = null;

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

function invalidateByType(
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

/** Apply a server event to the query cache and return the set of root
 *  query keys that were fully written through. Those keys don't need a
 *  follow-up invalidation — the cache is already correct. */
export function applyRealtimeCacheUpdate(
  msg: WsServerMessage,
  queryClient: QueryClient,
): Set<string> {
  const handled = new Set<string>();

  if (msg.type === "task.updated") {
    // writeUpdate throws if the task isn't yet in the collection (e.g.,
    // collection hasn't loaded). Silently ignore — the subsequent
    // invalidateByType will trigger a refetch that picks up the change.
    try { tasksCollection.utils.writeUpdate(msg.task); } catch { /* ignore */ }
    handled.add("tasks");
    return handled;
  }

  if (msg.type === "project.updated") {
    // Event payload only carries `projectId`. Trigger a collection
    // refetch so projectsCollection picks up the new row data.
    queryClient.refetchQueries({ queryKey: ["projects-collection"] });
    handled.add("projects");
    return handled;
  }

  if (msg.type === "workspace.files-changed") {
    // The only file-tree event after the shell-native paths refactor.
    //
    // Three consumers care:
    //   • Full workspace explorer (/workspace) — invalidate the
    //     directory the change lives in and the file query for the
    //     exact path. Glob results may also have shifted, so refresh
    //     those too (cheap; usually unmounted).
    //   • Project file tree (sidebar + project page) — when the path
    //     lives under /projects/<slug>/, look the slug up in the
    //     projects collection to find the projectId and invalidate
    //     ["project-files", projectId] / ["project-file", projectId].
    //     Falling back to a broad invalidate if the slug isn't
    //     known yet (e.g. brand-new project the client hasn't fetched).
    //   • Agent terminal file tree — broad invalidate since the
    //     /scratch/<agentTaskId>/ scoping convention is gone.
    const parentDir = (() => {
      const idx = msg.path.lastIndexOf("/");
      if (idx <= 0) return "/";
      return msg.path.slice(0, idx) || "/";
    })();
    queryClient.invalidateQueries({
      queryKey: ["workspace-files", parentDir],
    });
    queryClient.invalidateQueries({
      queryKey: ["workspace-file", msg.path],
    });
    queryClient.invalidateQueries({ queryKey: ["workspace-glob"] });

    const projectMatch = msg.path.match(/^\/projects\/([^/]+)/);
    if (projectMatch) {
      const slug = projectMatch[1];
      // Project rows from the collection cache. We avoid pulling in
      // useProjects here (no React hook in a plain fn) and read from
      // the query cache directly. The cache key is whatever
      // projectsCollection uses; for safety we check both common
      // shapes seen elsewhere in this file.
      const collectionCache =
        (queryClient.getQueryData(["projects-collection"]) as
          | Array<{ id: string; slug?: string }>
          | undefined) ?? [];
      const hit = collectionCache.find((p) => p.slug === slug);
      if (hit) {
        queryClient.invalidateQueries({
          queryKey: ["project-files", hit.id],
        });
        queryClient.invalidateQueries({
          queryKey: ["project-file", hit.id],
        });
      } else {
        // Fallback — broad invalidate; cheap since the trees only
        // mount for the currently-open project.
        queryClient.invalidateQueries({ queryKey: ["project-files"] });
        queryClient.invalidateQueries({ queryKey: ["project-file"] });
      }
      handled.add("project-files");
      handled.add("project-file");
      handled.add("projects");
    }

    queryClient.invalidateQueries({ queryKey: ["agent-task-files"] });
    queryClient.invalidateQueries({ queryKey: ["agent-task-file"] });
    handled.add("workspace-files");
    handled.add("workspace-file");
    return handled;
  }

  if (msg.type === "task.created") {
    // writeUpsert: handles the race where an optimistic insert already
    // landed the row before the WS confirmation arrives.
    tasksCollection.utils.writeUpsert(msg.task);
    handled.add("tasks");
    return handled;
  }

  if (msg.type === "task.deleted") {
    // writeDelete throws if the task isn't in the collection yet. Silently
    // ignore — the follow-up invalidation still triggers a refetch.
    try { tasksCollection.utils.writeDelete(msg.taskId); } catch { /* ignore */ }
    handled.add("tasks");
    return handled;
  }

  if (msg.type === "task.moved") {
    // Payload carries the position fields directly — patch them in
    // without a full refetch. The kanban agent reorders rapidly; a
    // refetch per move would be ~200KB × N events.
    const existing = tasksCollection.get(msg.taskId);
    if (existing) {
      tasksCollection.utils.writeUpdate({
        ...existing,
        projectId: msg.projectId,
        sectionId: msg.sectionId,
        orderNum: msg.orderNum,
      });
    }
    handled.add("tasks");
    return handled;
  }

  if (msg.type === "comment.deleted") {
    // writeDelete throws if the row isn't in the collection (never
    // hydrated, or already removed by the optimistic delete that
    // triggered this broadcast). Swallow either way.
    try {
      commentsCollection.utils.writeDelete(msg.commentId);
    } catch {
      /* not in collection — fine */
    }
    handled.add("comments");
    return handled;
  }

  if (msg.type === "comment.created") {
    const comment = {
      ...msg.comment,
      author: "author" in msg.comment ? msg.comment.author : null,
    } as CommentWithAuthor;
    // writeUpsert: handles the race where the optimistic insert
    // already landed the row before this confirmation arrived.
    commentsCollection.utils.writeUpsert(comment);
    handled.add("comments");
  }

  return handled;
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
  maybeToastAgentFailure(msg);
  const handled = applyRealtimeCacheUpdate(msg, queryClient);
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
