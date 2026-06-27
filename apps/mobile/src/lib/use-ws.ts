import {
  applyRealtimeUpdate,
  type WsServerMessage,
} from "@liaoran/shared";
import { useEffect } from "react";
import { tokens } from "../auth/tokens";
import { commentsCollection, loadCommentsForTask } from "../collections/comments";
import { labelsCollection } from "../collections/labels";
import { projectsCollection } from "../collections/projects";
import { sectionsCollection } from "../collections/sections";
import { tasksCollection } from "../collections/tasks";
import { offlineRuntime } from "../offline/runtime";
import { queryClient } from "../query-client";
import { CLOUD_URL } from "./env";

// Module-singleton socket so concurrent useWsConnection calls — e.g.,
// remounting the root layout via Fast Refresh — don't open duplicates.
let ws: WebSocket | null = null;
let wsSubscriberCount = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let connectPromise: Promise<void> | null = null;
// Only RE-connects need the catch-up refetch — broadcasts sent while
// the socket was down are gone; the boot fetch covers the first connect.
let hadConnection = false;

function handleMessage(msg: WsServerMessage) {
  // Shared cross-platform write-through for the collection-mirrored
  // events (task.*, project.updated, comment.*, workspace.files-changed).
  // Mirrors apps/web/src/hooks/use-ws.ts.
  applyRealtimeUpdate(msg, {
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

  // Mobile-only: any agent.* event (queued, started, completed, failed)
  // invalidates the agent-tasks query family so the "Running" pill on
  // task rows + the activity card in detail refresh without a manual
  // reload. Web folds this into its TYPE_PREFIX_TO_QUERY_KEYS table;
  // mobile doesn't share that surface yet, so the prefix dispatch
  // lives inline here.
  if (msg.type.startsWith("agent.")) {
    queryClient.invalidateQueries({ queryKey: ["agent-tasks"] });
    queryClient.invalidateQueries({ queryKey: ["agent-task"] });
  }
  if (msg.type.startsWith("notification.")) {
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }
}

function buildWsUrl(token: string): string {
  // CLOUD_URL is http(s)://host — swap scheme for ws(s) and attach the
  // access token as a query param (RN WebSocket can't set headers).
  const http = new URL(CLOUD_URL);
  const scheme = http.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${http.host}/ws?token=${encodeURIComponent(token)}`;
}

function hasLiveSocket() {
  return (
    ws?.readyState === WebSocket.OPEN ||
    ws?.readyState === WebSocket.CONNECTING
  );
}

function clearReconnectTimer() {
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
}

function scheduleReconnect(delayMs: number) {
  if (wsSubscriberCount <= 0) {
    return;
  }
  clearReconnectTimer();
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    void connect();
  }, delayMs);
}

function closeSocket() {
  if (!ws) {
    return;
  }
  // Detach onclose before closing: close() fires it asynchronously and
  // the handler schedules a reconnect, which would otherwise outlive an
  // unmount/remount cycle and keep opening orphaned sockets.
  ws.onclose = null;
  ws.close();
  ws = null;
}

function connect() {
  if (wsSubscriberCount <= 0 || hasLiveSocket() || connectPromise) {
    return;
  }

  connectPromise = (async () => {
    const accessToken = await tokens.getAccessToken();
    if (wsSubscriberCount <= 0) {
      return;
    }
    if (!accessToken) {
      scheduleReconnect(5000);
      return;
    }

    const socket = new WebSocket(buildWsUrl(accessToken));
    ws = socket;
    socket.onopen = () => {
      // The live socket is the strongest online signal: flush the
      // offline outbox, and on re-connects refetch collections to
      // recover broadcasts missed while disconnected.
      offlineRuntime.notifyWsConnected();
      if (hadConnection) offlineRuntime.reconcile();
      hadConnection = true;
    };
    socket.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data as string) as WsServerMessage;
        handleMessage(msg);
      } catch {
        /* ignore malformed payloads */
      }
    };
    socket.onclose = () => {
      if (ws === socket) {
        ws = null;
      }
      scheduleReconnect(2000);
    };
  })().finally(() => {
    connectPromise = null;
  });

  return connectPromise;
}

/**
 * Opens a single WebSocket to the cloud's /ws endpoint while mounted.
 * Server-pushed task/project/comment events flow into the matching
 * TanStack DB collections so the UI updates without a manual refresh.
 * Reconnects with a 2s back-off on close; defers initial connect when
 * the user isn't signed in yet (retries every 5s).
 */
export function useWsConnection() {
  useEffect(() => {
    wsSubscriberCount += 1;
    void connect();
    return () => {
      wsSubscriberCount = Math.max(0, wsSubscriberCount - 1);
      if (wsSubscriberCount === 0) {
        clearReconnectTimer();
        closeSocket();
      }
    };
  }, []);
}
