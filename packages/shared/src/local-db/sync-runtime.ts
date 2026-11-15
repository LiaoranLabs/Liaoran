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
import { SPACE_PERMISSION_DENIED_ERROR_CODE } from "../organizations.ts";
import type { LocalDb } from "./types.ts";

export interface LocalFirstSyncRuntime {
  status: SyncStatusStore;
  pull(): Promise<void>;
  enqueueChanges(
    changes: readonly CanonicalEntityChange[],
  ): Promise<CanonicalEntityChange[]>;
  requestDrain(): void;
  reconcile(options?: { remoteHead?: number; generation?: string }): void;
  notifyWsConnected(): void;
  start(): Promise<void>;
  stop(): void;
  clear(): Promise<void>;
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
  let active = false;
  let writesSuspended = false;
  let epoch = 0;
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
        break;
      case "connectionChange":
        status.update({
          isOnline: event.state === "connected" || event.state === "connecting",
        });
        break;
      case "syncError": {
        const error = event.error instanceof ApiError ? event.error : null;
        const writeDenied =
          error?.status === 403 &&
          (error.body as { code?: unknown } | null)?.code ===
            SPACE_PERMISSION_DENIED_ERROR_CODE;
        if (writeDenied) {
          writesSuspended = true;
          db.getSyncClient().setOutboxSuspended(true);
        }
        status.update({
          isSyncing: false,
          isOnline: false,
          upgradeRequired: error?.status === 426,
          permissionDenied: writesSuspended || error?.status === 403,
        });
        if (!writeDenied && error && [403, 426].includes(error.status))
          runtime.stop();
        break;
      }
      case "mutationRejected":
        status.recordFailedOp(event, event.error, now());
        break;
    }
  });
  const run = async (): Promise<void> => {
    if (!active || status.getSnapshot().upgradeRequired) return;
    // The engine serializes wake-ups and emits status, including failures.
    await db
      .getSyncClient()
      .syncNow()
      .catch(() => undefined);
  };
  const runtime: LocalFirstSyncRuntime = {
    status,
    async start() {
      if (status.getSnapshot().upgradeRequired) return;
      if (active && !writesSuspended) return startPromise ?? undefined;
      if (active) runtime.stop();
      active = true;
      writesSuspended = false;
      db.getSyncClient().setOutboxSuspended(false);
      status.update({ permissionDenied: false });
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
      status.update({ isSyncing: false });
      void db.pauseSync().catch(() => undefined);
    },
    async clear() {
      runtime.stop();
      writesSuspended = false;
      await db.clear();
      status.update({
        pendingCount: 0,
        isSyncing: false,
        lastSyncedAt: null,
        upgradeRequired: false,
        permissionDenied: false,
      });
      status.takeFailedOps();
    },
    async enqueueChanges(changes) {
      if (status.getSnapshot().upgradeRequired)
        throw new Error(SYNC_UPGRADE_REQUIRED_ERROR);
      if (status.getSnapshot().permissionDenied)
        throw new ApiError("This team is read-only.", 403, {
          code: "space_read_only",
        });
      const queued = await db.enqueueLocalChanges(changes);
      updatePending();
      // The engine schedules durable outbox work after its configured batch delay.
      return queued;
    },
    pull: run,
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
      void run();
    },
    notifyWsConnected() {
      runtime.reconcile();
    },
  };
  return runtime;
}
