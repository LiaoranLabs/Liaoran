import type { CommentWithAuthor, Task, WsServerMessage } from "@liaoran/shared";
import { TaskSchema } from "@liaoran/shared";
import { useCallback, useEffect, useRef } from "react";
import { tokens } from "../auth/tokens";
import { commentsCollection } from "../collections/comments";
import { projectsCollection } from "../collections/projects";
import { tasksCollection } from "../collections/tasks";
import { queryClient } from "../query-client";
import { CLOUD_URL } from "./env";

// Server payloads ride over JSON, so Date fields arrive as ISO
// strings. The collection's queryFn parses through TaskSchema for
// initial loads — do the same here so WS-driven updates have the
// matching Date instances (consumers call `.getTime()` etc.).
function coerceTask(raw: unknown): Task {
  return TaskSchema.parse(raw);
}

// Module-singleton socket so concurrent useWsConnection calls — e.g.,
// remounting the root layout via Fast Refresh — don't open duplicates.
let ws: WebSocket | null = null;

function handleMessage(msg: WsServerMessage) {
  // Mirrors apps/web/src/hooks/use-ws.ts's applyRealtimeCacheUpdate
  // for the events that matter to mobile (no agent terminal, no
  // notifications surface yet, so those are ignored).
  if (msg.type === "task.updated") {
    try {
      tasksCollection.utils.writeUpdate(coerceTask(msg.task));
    } catch {
      /* not in collection yet — collection refetch will pick it up */
    }
    return;
  }
  if (msg.type === "task.created") {
    try {
      tasksCollection.utils.writeUpsert(coerceTask(msg.task));
    } catch {
      /* parse failure — skip rather than poison the cache */
    }
    return;
  }
  if (msg.type === "task.deleted") {
    try {
      tasksCollection.utils.writeDelete(msg.taskId);
    } catch {
      /* not in collection — fine */
    }
    return;
  }
  if (msg.type === "task.moved") {
    const existing = tasksCollection.get(msg.taskId);
    if (existing) {
      tasksCollection.utils.writeUpdate({
        ...existing,
        projectId: msg.projectId,
        sectionId: msg.sectionId,
        orderNum: msg.orderNum,
      });
    }
    return;
  }
  if (msg.type === "project.updated") {
    void projectsCollection.utils.refetch();
    return;
  }
  if (msg.type === "comment.created") {
    const comment = {
      ...msg.comment,
      author: "author" in msg.comment ? msg.comment.author : null,
    } as CommentWithAuthor;
    commentsCollection.utils.writeUpsert(comment);
    return;
  }
  if (msg.type === "comment.deleted") {
    try {
      commentsCollection.utils.writeDelete(msg.commentId);
    } catch {
      /* not in collection — fine */
    }
    return;
  }
  // Mirror web's prefix dispatcher: any agent.* event (queued, started,
  // completed, failed) invalidates the agent-tasks query family so the
  // "Running" pill on task rows + the activity card in detail refresh
  // without a manual reload.
  if (msg.type.startsWith("agent.")) {
    queryClient.invalidateQueries({ queryKey: ["agent-tasks"] });
    queryClient.invalidateQueries({ queryKey: ["agent-task"] });
    return;
  }
  // Workspace file events — the UserWorkspace DO broadcasts a single
  // `workspace.files-changed` per file change after the shell-native
  // paths refactor. Mobile keys its `useQuery`s as
  // `["project-files", projectId, dir]` / `["project-file", projectId, path]`,
  // and the project's directory in the unified workspace is
  // `/projects/<slug>/`. Mobile doesn't currently load the
  // projects list eagerly enough to map slug → projectId, so for
  // now we broad-invalidate on any /projects/-prefixed path. The
  // file browser only mounts for one project at a time so the
  // refetch fan-out stays bounded in practice.
  if (msg.type === "workspace.files-changed") {
    const path = (msg as { path?: string }).path;
    if (typeof path === "string" && path.startsWith("/projects/")) {
      queryClient.invalidateQueries({ queryKey: ["project-files"] });
      queryClient.invalidateQueries({ queryKey: ["project-file"] });
    }
  }
}

function buildWsUrl(token: string): string {
  // CLOUD_URL is http(s)://host — swap scheme for ws(s) and attach the
  // bearer as a query param (RN WebSocket can't set headers).
  const http = new URL(CLOUD_URL);
  const scheme = http.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${http.host}/ws?token=${encodeURIComponent(token)}`;
}

/**
 * Opens a single WebSocket to the cloud's /ws endpoint while mounted.
 * Server-pushed task/project/comment events flow into the matching
 * TanStack DB collections so the UI updates without a manual refresh.
 * Reconnects with a 2s back-off on close; defers initial connect when
 * the user isn't signed in yet (retries every 5s).
 */
export function useWsConnection() {
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const connect = useCallback(async () => {
    if (ws?.readyState === WebSocket.OPEN) return;
    const bearer = await tokens.getBearer();
    if (!bearer) {
      reconnectTimer.current = setTimeout(() => void connect(), 5000);
      return;
    }
    ws = new WebSocket(buildWsUrl(bearer));
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data as string) as WsServerMessage;
        handleMessage(msg);
      } catch {
        /* ignore malformed payloads */
      }
    };
    ws.onclose = () => {
      ws = null;
      reconnectTimer.current = setTimeout(() => void connect(), 2000);
    };
    ws.onerror = () => {
      /* onclose will follow and trigger the reconnect timer */
    };
  }, []);

  useEffect(() => {
    void connect();
    return () => {
      clearTimeout(reconnectTimer.current);
      ws?.close();
      ws = null;
    };
  }, [connect]);
}
