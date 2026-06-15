import {
  buildPersistKey,
  createOfflineRuntime,
  createQueryCachePersistence,
  type ConnectivitySource,
  type OutboxOp,
  type OutboxStore,
} from "@liaoran/shared";
import { AppState, Platform } from "react-native";

import { api } from "../api/client";
import { queryClient } from "../query-client";
import { offlineStorage } from "./storage";

// Mobile is effectively single-account per device: the offline state
// uses one fixed scope and is purged on sign-out and on account switch
// (applySession compares /users/me ids).
const persistKey = buildPersistKey("device");
const outboxKey = `${persistKey}:outbox`;

const outboxStore: OutboxStore = {
  async load() {
    const raw = await offlineStorage.getItem(outboxKey);
    if (!raw) return [];
    try {
      return JSON.parse(raw) as OutboxOp[];
    } catch {
      return [];
    }
  },
  save: (ops) => offlineStorage.setItem(outboxKey, JSON.stringify(ops)),
};

/**
 * Without NetInfo the app has no push signal for native connectivity,
 * so "maybe online again" is approximated by: app foregrounding,
 * browser online events (RNW), and — strongest of all — the WebSocket
 * reconnecting (wired in use-ws.ts via notifyWsConnected). The drainer
 * treats request failures as ground truth, so a false positive just
 * costs one failed fetch.
 */
const connectivity: ConnectivitySource = {
  isOnline: () =>
    Platform.OS === "web" && typeof navigator !== "undefined"
      ? navigator.onLine
      : true,
  subscribe(onOnline) {
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") onOnline();
    });
    let removeWebListener = () => {};
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.addEventListener("online", onOnline);
      removeWebListener = () =>
        window.removeEventListener("online", onOnline);
    }
    return () => {
      appState.remove();
      removeWebListener();
    };
  },
};

export const offlineRuntime = createOfflineRuntime({
  api,
  queryClient,
  outboxStore,
  connectivity,
});

export const offlinePersistence = createQueryCachePersistence({
  queryClient,
  storage: offlineStorage,
  persistKey,
});

// While mutations are stranded offline, nudge the drainer periodically
// — AppState/WS signals can both miss a quiet connectivity recovery.
const RETRY_INTERVAL_MS = 30_000;
let retryTimer: ReturnType<typeof setInterval> | null = null;
offlineRuntime.status.subscribe(() => {
  const { isOnline, pendingCount } = offlineRuntime.status.getSnapshot();
  const shouldRetry = !isOnline && pendingCount > 0;
  if (shouldRetry && !retryTimer) {
    retryTimer = setInterval(() => offlineRuntime.requestDrain(), RETRY_INTERVAL_MS);
  } else if (!shouldRetry && retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
});

let bootPromise: Promise<void> | null = null;

/**
 * Hydrate the persisted snapshot, then start the outbox (replaying
 * pending edits over it). Idempotent — the root layout awaits this
 * before rendering the app shell.
 */
export function bootOffline(): Promise<void> {
  bootPromise ??= (async () => {
    try {
      await offlinePersistence.restore();
    } catch {
      // A broken snapshot must never block boot.
    }
    offlinePersistence.start();
    await offlineRuntime.start();
    // Flush the throttled snapshot when the app backgrounds — iOS can
    // kill a backgrounded app at any time.
    AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        void offlinePersistence.flush().catch(() => undefined);
      }
    });
  })();
  return bootPromise;
}

/** Sign-out / account switch: drop everything cached on this device. */
export async function clearOfflineState(): Promise<void> {
  await Promise.allSettled([
    offlinePersistence.clear(),
    offlineRuntime.clear(),
  ]);
}
