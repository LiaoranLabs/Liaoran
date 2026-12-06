import type { WsServerMessage } from "@liaoran/shared";
import { applySandboxStatusEvent, refreshSandboxJobs } from "@liaoran/shared/hooks/use-sandbox";
import { useEffect } from "react";
import {
  getApiRequestGateSnapshot,
  subscribeApiRequestGate,
  type ApiRequestGateSnapshot,
} from "../api/request-gate";
import { offlineRuntime } from "../offline/runtime";
import { queryClient } from "../query-client";
import { CLOUD_URL } from "./env";
import {
  workspaceFileShareKey,
  workspaceFileShareKeyPrefix,
} from "./use-workspace-files";
import { resolveWsAuthDecision } from "./ws-auth";
import {
  getSpaceSnapshot,
  isCurrentSpace,
  scopedUrl,
  subscribeSpace,
} from "../stores/space-store";
import { refreshUserProfileQueries } from "./user-profile-cache";
import { refreshUserProfileIdentity } from "./user-profile";

let ws: WebSocket | null = null;
let wsSubscriberCount = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let connectPromise: Promise<void> | null = null;
let forceRefreshNextConnect = false;
let requestGateSnapshot = getApiRequestGateSnapshot();

function handleMessage(msg: WsServerMessage) {
  if (msg.type === "user.updated") {
    const scope = getSpaceSnapshot();
    const ownIdentity = scope.userId === msg.userId;
    void refreshUserProfileQueries(
      queryClient,
      () => isCurrentSpace(scope),
      ownIdentity,
    )
      .then((current) => {
        if (current && ownIdentity) void refreshUserProfileIdentity(msg.userId);
      })
      .catch(() => undefined);
  }
  if (msg.type === "sync.changed") {
    offlineRuntime.reconcile({
      remoteHead: msg.head,
      generation: msg.generation,
    });
  }

  if (msg.type.startsWith("agent.")) {
    queryClient.invalidateQueries({ queryKey: ["agent-tasks"] });
    queryClient.invalidateQueries({ queryKey: ["agent-task"] });
  }
  if (msg.type.startsWith("notification.")) {
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }
  if (msg.type === "sandbox.status-changed") {
    applySandboxStatusEvent(queryClient, msg.status, msg.progress);
  }
  if (msg.type === "sandbox.jobs-changed") {
    void refreshSandboxJobs(queryClient, msg.tenantId);
  }
  if (msg.type === "workspace.files-changed") {
    queryClient.invalidateQueries({ queryKey: ["workspace-files"] });
    queryClient.invalidateQueries({ queryKey: ["workspace-file"] });
    queryClient.invalidateQueries({
      queryKey:
        msg.entryType === "directory"
          ? workspaceFileShareKeyPrefix
          : workspaceFileShareKey(msg.path),
    });
  }
  if (msg.type === "workspace.file-share-changed") {
    queryClient.invalidateQueries({
      queryKey: msg.path
        ? workspaceFileShareKey(msg.path)
        : workspaceFileShareKeyPrefix,
    });
  }
}

function buildWsUrl(token: string): string {
  const http = new URL(CLOUD_URL);
  const scheme = http.protocol === "https:" ? "wss:" : "ws:";
  return scopedUrl(
    `${scheme}//${http.host}/ws?token=${encodeURIComponent(token)}`,
  );
}

function hasLiveSocket() {
  return (
    ws?.readyState === WebSocket.OPEN || ws?.readyState === WebSocket.CONNECTING
  );
}

function clearReconnectTimer() {
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
}

function scheduleReconnect(delayMs: number) {
  if (wsSubscriberCount <= 0 || requestGateSnapshot.paused) {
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

  ws.onopen = null;
  ws.onmessage = null;
  ws.onclose = null;
  ws.close();
  ws = null;
}

function connect() {
  if (
    wsSubscriberCount <= 0 ||
    requestGateSnapshot.paused ||
    hasLiveSocket() ||
    connectPromise
  ) {
    return;
  }

  const epoch = requestGateSnapshot.epoch;
  const connecting = async () => {
    const auth = await resolveWsAuthDecision({
      forceRefresh: forceRefreshNextConnect,
    });
    if (
      wsSubscriberCount <= 0 ||
      requestGateSnapshot.paused ||
      requestGateSnapshot.epoch !== epoch
    ) {
      return;
    }
    if (auth.type === "retry") {
      scheduleReconnect(5000);
      return;
    }
    if (auth.type === "stop") {
      forceRefreshNextConnect = false;
      return;
    }
    forceRefreshNextConnect = false;

    const socket = new WebSocket(buildWsUrl(auth.token));
    ws = socket;
    socket.onopen = () => {
      if (
        ws !== socket ||
        requestGateSnapshot.paused ||
        requestGateSnapshot.epoch !== epoch
      ) {
        return;
      }

      offlineRuntime.notifyWsConnected();
    };
    socket.onmessage = (evt) => {
      if (
        ws !== socket ||
        requestGateSnapshot.paused ||
        requestGateSnapshot.epoch !== epoch
      ) {
        return;
      }
      try {
        const msg = JSON.parse(evt.data as string) as WsServerMessage;
        handleMessage(msg);
      } catch {}
    };
    socket.onclose = () => {
      if (ws === socket) {
        ws = null;
      }
      if (requestGateSnapshot.paused || requestGateSnapshot.epoch !== epoch) {
        return;
      }
      forceRefreshNextConnect = true;
      scheduleReconnect(2000);
    };
  };

  const tracked = connecting().finally(() => {
    if (connectPromise === tracked) connectPromise = null;

    if (
      wsSubscriberCount > 0 &&
      !requestGateSnapshot.paused &&
      requestGateSnapshot.epoch !== epoch
    ) {
      void connect();
    }
  });
  connectPromise = tracked;

  return tracked;
}

subscribeApiRequestGate((snapshot: ApiRequestGateSnapshot) => {
  const wasPaused = requestGateSnapshot.paused;
  requestGateSnapshot = snapshot;
  if (snapshot.paused) {
    clearReconnectTimer();
    forceRefreshNextConnect = false;
    closeSocket();
    return;
  }
  if (wasPaused && wsSubscriberCount > 0) void connect();
});

let socketScope = "";
subscribeSpace(() => {
  const { userId, space, epoch, switching } = getSpaceSnapshot();
  const scope = JSON.stringify([userId, space?.id, epoch, switching]);
  if (scope === socketScope) return;
  socketScope = scope;
  clearReconnectTimer();
  closeSocket();
  if (wsSubscriberCount > 0 && !requestGateSnapshot.paused) void connect();
});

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
