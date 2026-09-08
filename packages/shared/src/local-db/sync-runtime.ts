import type { HttpClient } from "../http/types.ts";
import { ApiError } from "../http/errors.ts";
import {
  createSyncStatusStore,
  type SyncStatusStore,
} from "../offline/sync-status.ts";
import {
  SYNC_UPGRADE_REQUIRED_ERROR,
  type CanonicalEntityChange,
} from "../sync/oplog.ts";
import type { LocalDb } from "./types.ts";

export interface LocalFirstSyncRuntime {
  status: SyncStatusStore;
  pull(): Promise<void>;
  enqueueChanges(
    changes: readonly CanonicalEntityChange[],
  ): Promise<CanonicalEntityChange[]>;
  requestDrain(): void;
  drain(): Promise<void>;
  reconcile(options?: { remoteHead?: number; generation?: string }): void;
  notifyWsConnected(): void;
  start(): Promise<void>;
  stop(): void;
  clear(): Promise<void>;
  subscribeRefetch(refetch: () => void | Promise<void>): () => void;
}
export interface LocalFirstSyncRuntimeDeps {
  api: HttpClient;
  db: LocalDb;
  now?: () => number;
  localPushDelayMs?: number;
  reconcileIntervalMs?: number;
}

/** Platform lifecycle/status facade. All bootstrap, replay and transaction work is delegated to the sync engine. */
export function createLocalFirstSyncRuntime({
  api,
  db,
  now = Date.now,
  localPushDelayMs = 1500,
  reconcileIntervalMs = 5 * 60_000,
}: LocalFirstSyncRuntimeDeps): LocalFirstSyncRuntime {
  const status = createSyncStatusStore();
  const refetchers = new Set<() => void | Promise<void>>();
  let active = false;
  let epoch = 0;
  let syncing: Promise<void> | null = null;
  let startPromise: Promise<void> | null = null;
  db.configureSync(api, { localPushDelayMs, reconcileIntervalMs });
  const updatePending = () =>
    status.update({ pendingCount: db.getPendingOperationCount() });
  db.onSyncEvent((event) => {
    if (!active) return;
    updatePending();
    switch (event.type) {
      case "syncStart":
        status.update({ isSyncing: true });
        break;
      case "syncComplete":
        status.update({
          isSyncing: false,
          isOnline: true,
          lastSyncedAt: now(),
        });
        for (const refetch of refetchers)
          void Promise.resolve()
            .then(refetch)
            .catch(() => undefined);
        break;
      case "connectionChange":
        status.update({
          isOnline: event.state === "connected" || event.state === "connecting",
        });
        break;
      case "syncError":
        status.update({
          isSyncing: false,
          isOnline: false,
          upgradeRequired:
            event.error instanceof ApiError && event.error.status === 426,
        });
        if (event.error instanceof ApiError && event.error.status === 426)
          runtime.stop();
        break;
      case "mutationRejected":
        status.recordFailedOp(event, event.error, now());
        break;
    }
  });
  const run = async (): Promise<void> => {
    if (!active || status.getSnapshot().upgradeRequired) return;
    if (syncing) return syncing;
    const current = epoch;
    const engine = db.getSyncClient();
    const promise = (async () => {
      try {
        await engine.syncNow();
        // syncNow sends after pulling; a second native pass applies accepted receipts even without a WebSocket.
        if (active && epoch === current) await engine.syncNow();
      } catch (error) {
        if (active && epoch === current)
          status.update({
            isSyncing: false,
            isOnline: false,
            upgradeRequired: error instanceof ApiError && error.status === 426,
          });
      } finally {
        if (active && epoch === current) updatePending();
      }
    })();
    syncing = promise;
    try {
      await promise;
    } finally {
      if (syncing === promise) syncing = null;
    }
  };
  const runtime: LocalFirstSyncRuntime = {
    status,
    async start() {
      if (status.getSnapshot().upgradeRequired) return;
      if (active) return startPromise ?? undefined;
      active = true;
      const current = ++epoch;
      startPromise = (async () => {
        await db.resumeSync();
        if (!active || current !== epoch) return;
        updatePending();
        await run();
      })().catch((error) => {
        if (current === epoch) {
          active = false;
          status.update({ isSyncing: false, isOnline: false });
        }
        throw error;
      });
      return startPromise;
    },
    stop() {
      active = false;
      epoch++;
      startPromise = null;
      syncing = null;
      status.update({ isSyncing: false });
      void db.pauseSync().catch(() => undefined);
    },
    async clear() {
      runtime.stop();
      await db.clear();
      status.update({
        pendingCount: 0,
        isSyncing: false,
        lastSyncedAt: null,
        upgradeRequired: false,
      });
      status.takeFailedOps();
    },
    async enqueueChanges(changes) {
      if (status.getSnapshot().upgradeRequired)
        throw new Error(SYNC_UPGRADE_REQUIRED_ERROR);
      const queued = await db.enqueueLocalChanges(changes);
      updatePending();
      // SDK's outbox schedules the batch after its configured debounce.
      return queued.map((entry) => entry.change);
    },
    pull: run,
    drain: run,
    requestDrain() {
      void run();
    },
    reconcile(options) {
      if (!active) return;
      if (
        options?.remoteHead !== undefined &&
        options.generation === db.getGeneration() &&
        options.remoteHead <= db.getWatermark()
      )
        return;
      db.notifyRemoteChange();
      void run();
    },
    notifyWsConnected() {
      if (active) {
        db.notifyRemoteChange();
        void run();
      }
    },
    subscribeRefetch(refetch) {
      refetchers.add(refetch);
      return () => refetchers.delete(refetch);
    },
  };
  return runtime;
}
