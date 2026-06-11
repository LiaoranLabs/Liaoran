import {
  buildPersistKey,
  createOfflineRuntime,
  createQueryCachePersistence,
  type ConnectivitySource,
  type OutboxOp,
  type OutboxStore,
} from "@liaoran/shared";

import { api } from "@/api/client";
import { offlineStorage } from "@/lib/offline-storage";
import { clearCachedSession, readCachedSession } from "@/lib/session-cache";
import { queryClient } from "@/query-client";

// Scope all offline state to the last authenticated user. Before the
// first sign-in there is nothing cached, so the anonymous scope only
// ever holds an empty snapshot.
const persistKey = buildPersistKey(readCachedSession()?.userId ?? "anonymous");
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

const connectivity: ConnectivitySource = {
  isOnline: () => navigator.onLine,
  subscribe(onOnline) {
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  },
};

/**
 * Only one tab may replay the shared queue at a time. Browsers without
 * the Web Locks API fall back to unguarded drains — safe because every
 * op replay is idempotent (client ids / field deltas), just wasteful.
 */
const exclusiveDrain = async (run: () => Promise<void>): Promise<void> => {
  const locks = navigator.locks;
  if (!locks) {
    await run();
    return;
  }
  await locks.request("liaoran-outbox-drain", run);
};

export const offlineRuntime = createOfflineRuntime({
  api,
  queryClient,
  outboxStore,
  connectivity,
  exclusiveDrain,
});

export const offlinePersistence = createQueryCachePersistence({
  queryClient,
  storage: offlineStorage,
  persistKey,
});

/**
 * Boot order matters: hydrate the snapshot first so the queued ops
 * replayed by `runtime.start()` land on top of it.
 */
export async function bootOffline(): Promise<void> {
  try {
    await offlinePersistence.restore();
  } catch {
    // A broken snapshot must never block boot — collections refetch.
  }
  offlinePersistence.start();
  await offlineRuntime.start();
  // The 1s persist throttle can miss the final snapshot of a closing
  // tab; flush on pagehide (fires on close, navigate and bfcache).
  window.addEventListener("pagehide", () => {
    void offlinePersistence.flush();
  });
}

/** Sign-out: drop everything cached for this user. */
export async function clearOfflineState(): Promise<void> {
  clearCachedSession();
  await Promise.allSettled([offlinePersistence.clear(), offlineRuntime.clear()]);
}
