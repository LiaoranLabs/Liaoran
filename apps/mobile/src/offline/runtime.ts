import {
  createLocalDb,
  createLocalFirstSyncRuntime,
} from "@liaoran/shared";
import { File, Paths } from "expo-file-system";
import { AppState, Platform } from "react-native";

import { api } from "../api/client";
import {
  createExpoSqliteAdapter,
  retainOnlyReplicaDatabase,
} from "./sqlite-adapter";

const SQLITE_MIME_TYPE = "application/vnd.sqlite3";
let activeUserId: string | null = null;
let suspendedUserId: string | null = null;

function localDbName(userId: string): string {
  return `liaoran-local-db-${encodeURIComponent(userId)}-v1.sqlite3`;
}

// expo-sqlite's web backend (wa-sqlite AccessHandlePoolVFS) holds exclusive
// OPFS sync access handles for one shared pool per origin, so exactly one
// live browsing context may open the replica. A second tab, or the previous
// document surviving an OAuth round-trip, otherwise fails
// createSyncAccessHandle and surfaces as "Error: sqlite3_open_v2".
//
// A held Web Lock also makes the page ineligible for bfcache, so navigating
// away destroys the leader's worker and releases its OPFS handles for the
// next document.
const REPLICA_WEB_LOCK = "liaoran-offline-replica";

interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable?: boolean; signal?: unknown },
    callback: (lock: unknown) => unknown,
  ): Promise<unknown>;
}

function webLocks(): LockManagerLike | null {
  const navigatorLike = (
    globalThis as { navigator?: { locks?: LockManagerLike } }
  ).navigator;
  return navigatorLike?.locks ?? null;
}

// The pool handles are never returned by closeAsync — the worker keeps them
// until the page dies — so the lease is page-scoped: acquired once, held
// until this document is destroyed, never released early.
let replicaLeaseHeld = false;
let replicaTakeoverQueued = false;

function holdReplicaLeaseForever(): Promise<never> {
  replicaLeaseHeld = true;
  return new Promise<never>(() => {});
}

async function acquireReplicaLease(): Promise<boolean> {
  if (replicaLeaseHeld) return true;
  const locks = webLocks();
  // Native platforms have one runtime per install; nothing to coordinate.
  if (!locks) return true;
  return new Promise<boolean>((resolve) => {
    locks
      .request(REPLICA_WEB_LOCK, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return;
        }
        resolve(true);
        return holdReplicaLeaseForever();
      })
      // A lock-manager failure must not disable offline support outright.
      .catch(() => resolve(true));
  });
}

// When another page owns the pool, queue for the lock so this tab boots its
// replica as soon as that page closes, instead of staying online-only.
function scheduleReplicaTakeover(): void {
  const locks = webLocks();
  if (!locks || replicaTakeoverQueued || replicaLeaseHeld) return;
  replicaTakeoverQueued = true;
  void locks
    .request(REPLICA_WEB_LOCK, {}, (lock) => {
      replicaTakeoverQueued = false;
      if (!lock) return;
      if (!activeUserId) {
        // Nothing to boot; leave the lock free for other tabs.
        return;
      }
      // Mark the lease held before booting so the boot's own acquisition
      // short-circuits instead of re-queueing behind this very lock.
      const hold = holdReplicaLeaseForever();
      void bootOffline().catch(() => undefined);
      return hold;
    })
    .catch(() => {
      replicaTakeoverQueued = false;
    });
}

const sqliteAdapter = createExpoSqliteAdapter({
  databaseName: () => {
    if (!activeUserId) throw new Error("Offline replica user is not bound");
    return localDbName(activeUserId);
  },
});

export const localDb = createLocalDb({
  adapter: sqliteAdapter,
});

export const offlineRuntime = createLocalFirstSyncRuntime({
  api,
  db: localDb,
});

const RETRY_INTERVAL_MS = 30_000;
let retryTimer: ReturnType<typeof setInterval> | null = null;
offlineRuntime.status.subscribe(() => {
  const { isOnline, pendingCount } = offlineRuntime.status.getSnapshot();
  const shouldRetry = !isOnline && pendingCount > 0;
  if (shouldRetry && !retryTimer) {
    retryTimer = setInterval(
      () => offlineRuntime.requestDrain(),
      RETRY_INTERVAL_MS,
    );
  } else if (!shouldRetry && retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
});

let bootPromise: Promise<void> | null = null;
let bootSession = 0;
let appStateSubscription: ReturnType<typeof AppState.addEventListener> | null =
  null;

export function bootOffline(): Promise<void> {
  if (!activeUserId) return Promise.resolve();
  if (bootPromise) return bootPromise;
  const session = bootSession;
  const bootDbName = localDbName(activeUserId);
  const boot = (async () => {
    if (!(await acquireReplicaLease())) {
      scheduleReplicaTakeover();
      throw new Error(
        "Offline replica is owned by another tab; staying online-only",
      );
    }
    if (session !== bootSession) return;
    // Web only: reclaim the OPFS pool slots held by other accounts' or older
    // versions' replicas before the adapter opens this one.
    await retainOnlyReplicaDatabase(bootDbName).catch(() => undefined);
    if (session !== bootSession) return;
    await offlineRuntime.start();
    // stopOffline already invalidated the old runtime synchronously. A stale
    // completion must not stop a newer start that now owns this singleton.
    if (session !== bootSession) return;
    appStateSubscription ??= AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        void localDb.flush().catch(() => undefined);
      }
      if (state === "active") {
        offlineRuntime.reconcile();
      }
    });
  })();
  const tracked = boot.catch((error) => {
    // An older failed boot can settle after stop/remount installed a new boot.
    // Clear only the promise owned by this exact attempt.
    if (bootPromise === tracked) bootPromise = null;
    throw error;
  });
  bootPromise = tracked;
  return tracked;
}

export async function stopOffline(): Promise<void> {
  bootSession += 1;
  bootPromise = null;
  appStateSubscription?.remove();
  appStateSubscription = null;
  offlineRuntime.stop();
  await localDb.close().catch(() => undefined);
}

export async function bindOfflineUser(userId: string): Promise<void> {
  if (!userId) throw new Error("Offline replica user is required");
  if (activeUserId !== userId) {
    await stopOffline();
    activeUserId = userId;
  }
  suspendedUserId = null;
  await bootOffline();
}

// Stop using the current account replica before an unverified token is
// installed. Closing the handle prevents the old runtime from sending requests
// with the new bearer, while leaving the account's SQLite file intact for a
// later verified rebind.
export async function suspendOfflineUser(): Promise<{
  userId: string;
  wasActive: boolean;
} | null> {
  if (!activeUserId) {
    await localDb.unload();
    return suspendedUserId
      ? { userId: suspendedUserId, wasActive: false }
      : null;
  }
  const userId = activeUserId;
  await stopOffline();
  await localDb.unload();
  activeUserId = null;
  suspendedUserId = userId;
  return { userId, wasActive: true };
}

export async function clearOfflineState(options?: {
  clearSuspendedUserId?: string | null;
}): Promise<void> {
  // A page that does not own the OPFS pool cannot open the database to clear
  // it — every statement would throw. Detach this page's bookkeeping only;
  // the owning page clears the replica during its own sign-out.
  if (!(await acquireReplicaLease())) {
    await stopOffline();
    activeUserId = null;
    suspendedUserId = null;
    return;
  }
  // A suspended owner is the previous, not-yet-replaced account. If verifying
  // the new account failed, its sign-out must not destroy that previous
  // account's preserved replica. Only an actively verified/bound owner is
  // eligible for destructive local clearing.
  if (!activeUserId) {
    const userId = suspendedUserId;
    if (!userId || options?.clearSuspendedUserId !== userId) {
      suspendedUserId = null;
      await localDb.unload();
      return;
    }

    // The caller proved this detached replica belongs to the verified session
    // being signed out. Bind only the adapter name long enough to clear the
    // file; synchronization remains stopped.
    activeUserId = userId;
    let cleared = false;
    try {
      await offlineRuntime.clear();
      await localDb.unload();
      cleared = true;
    } finally {
      activeUserId = null;
      suspendedUserId = cleared ? null : userId;
    }
    return;
  }
  await stopOffline();
  await offlineRuntime.clear();
  await localDb.unload();
  activeUserId = null;
  suspendedUserId = null;
}

export async function resyncOfflineData(): Promise<void> {
  if (!activeUserId) throw new Error("Offline replica user is not bound");
  offlineRuntime.stop();
  await offlineRuntime.clear();
  await offlineRuntime.start();
}

export async function exportOfflineSqlite(): Promise<{
  filename: string;
  mimeType: string;
  uri: string;
}> {
  if (!activeUserId) throw new Error("Offline replica user is not bound");
  await localDb.flush();
  const bytes = await sqliteAdapter.exportDatabase();
  const filename = localDbName(activeUserId);
  if (Platform.OS === "web") {
    // expo-file-system has no web implementation; hand back an object URL
    // the caller downloads through the browser instead of sharing a file.
    const blob = new Blob([bytes as BlobPart], { type: SQLITE_MIME_TYPE });
    return {
      filename,
      mimeType: SQLITE_MIME_TYPE,
      uri: URL.createObjectURL(blob),
    };
  }
  const file = new File(Paths.cache, filename);
  file.create({ intermediates: true, overwrite: true });
  file.write(bytes);
  return {
    filename,
    mimeType: SQLITE_MIME_TYPE,
    uri: file.uri,
  };
}
