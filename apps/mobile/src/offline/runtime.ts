import {
  createLocalDb,
  createLocalFirstSyncRuntime,
} from "@liaoran/shared";
import { File, Paths } from "expo-file-system";
import { AppState } from "react-native";

import { api } from "../api/client";
import { createExpoSqliteAdapter } from "./sqlite-adapter";

const SQLITE_MIME_TYPE = "application/vnd.sqlite3";
let activeUserId: string | null = null;
let suspendedUserId: string | null = null;

function localDbName(userId: string): string {
  return `liaoran-local-db-${encodeURIComponent(userId)}-v1.sqlite3`;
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
  const boot = (async () => {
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
  const file = new File(Paths.cache, filename);
  file.create({ intermediates: true, overwrite: true });
  file.write(bytes);
  return {
    filename,
    mimeType: SQLITE_MIME_TYPE,
    uri: file.uri,
  };
}
