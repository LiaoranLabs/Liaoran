import {
  buildPersistKey,
  createOfflineRuntime,
  createQueryCachePersistence,
  type QueryCachePersistence,
  type ConnectivitySource,
  type OutboxOp,
  type OutboxStore,
} from "@liaoran/shared";

import { api } from "@/api/client";
import { offlineStorage } from "@/lib/offline-storage";
import { clearCachedSession, readCachedSession } from "@/lib/session-cache";
import { queryClient } from "@/query-client";

// Scope all offline state to the last authenticated user. The initial
// import can happen before a first SPA login writes the cached identity,
// so the scope is mutable and rebound from ProtectedRoute once the real
// user id is known.
let activeUserId = readCachedSession()?.userId ?? "anonymous";
let persistKey = buildPersistKey(activeUserId);
let outboxKey = `${persistKey}:outbox`;

function createPersistence(): QueryCachePersistence {
  return createQueryCachePersistence({
    queryClient,
    storage: offlineStorage,
    persistKey,
  });
}

export let offlinePersistence = createPersistence();
let stopPersistence: (() => void) | null = null;
let persistenceStarted = false;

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
  save: (ops) => {
    const key = outboxKey;
    return offlineStorage.setItem(key, JSON.stringify(ops));
  },
};

const connectivity: ConnectivitySource = {
  isOnline: () => navigator.onLine,
  subscribe(onOnline) {
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  },
};

/**
 * Only one tab may mutate the shared queue at a time. This covers both
 * replay and whole-array saves; otherwise two tabs can each append to
 * stale in-memory queues and the later save overwrites the earlier op.
 * The lock name intentionally reuses the former drain-only lock so a
 * mixed deploy still serializes new writes with old drain passes.
 */
const withOutboxLock = async <T,>(run: () => Promise<T>): Promise<T> => {
  const locks = navigator.locks;
  if (!locks) {
    return run();
  }
  return locks.request("liaoran-outbox-drain", run);
};

export const offlineRuntime = createOfflineRuntime({
  api,
  queryClient,
  outboxStore,
  connectivity,
  exclusiveDrain: withOutboxLock,
  exclusiveOutboxMutation: withOutboxLock,
});

async function migrateStorageKey(fromKey: string, toKey: string): Promise<void> {
  if (fromKey === toKey) return;
  const [existing, source] = await Promise.all([
    offlineStorage.getItem(toKey).catch(() => null),
    offlineStorage.getItem(fromKey).catch(() => null),
  ]);
  if (existing === null && source !== null) {
    await offlineStorage.setItem(toKey, source);
  }
  await offlineStorage.removeItem(fromKey).catch(() => undefined);
}

function startPersistence(): void {
  stopPersistence?.();
  stopPersistence = offlinePersistence.start();
  persistenceStarted = true;
}

/**
 * First-login SPA flow starts under the anonymous key because session
 * identity is not available at module import time. Rebind once the user
 * id is known, migrating any queued anonymous writes into the user scope.
 */
export async function bindOfflineSession(userId: string): Promise<void> {
  if (activeUserId === userId) return;

  await offlineRuntime.flushOutboxWrites();
  await offlinePersistence.flush().catch(() => undefined);
  stopPersistence?.();
  stopPersistence = null;

  const previousUserId = activeUserId;
  const previousPersistKey = persistKey;
  const previousOutboxKey = outboxKey;
  const nextPersistKey = buildPersistKey(userId);
  const nextOutboxKey = `${nextPersistKey}:outbox`;

  if (previousUserId === "anonymous") {
    await Promise.all([
      migrateStorageKey(previousPersistKey, nextPersistKey),
      migrateStorageKey(previousOutboxKey, nextOutboxKey),
    ]);
  }

  activeUserId = userId;
  persistKey = nextPersistKey;
  outboxKey = nextOutboxKey;
  offlinePersistence = createPersistence();

  await offlinePersistence.restore().catch(() => undefined);
  if (persistenceStarted) startPersistence();
  await offlineRuntime.reloadOutbox();
}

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
  startPersistence();
  await offlineRuntime.start();
  // The 1s persist throttle can miss the final snapshot of a closing
  // tab; flush on pagehide (fires on close, navigate and bfcache).
  window.addEventListener("pagehide", () => {
    void offlinePersistence.flush().catch(() => undefined);
  });
}

/** Sign-out: drop everything cached for this user. */
export async function clearOfflineState(): Promise<void> {
  clearCachedSession();
  stopPersistence?.();
  stopPersistence = null;
  persistenceStarted = false;
  await Promise.allSettled([offlinePersistence.clear(), offlineRuntime.clear()]);
}
