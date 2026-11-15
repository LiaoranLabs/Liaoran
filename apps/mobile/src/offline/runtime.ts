import { createLocalDb, createLocalFirstSyncRuntime } from "@liaoran/shared";
import { File, Paths } from "expo-file-system";
import { AppState, Platform } from "react-native";

import { apiForSpace } from "../api/client";
import {
  bindSpaceAccount,
  canWriteSpace,
  getSpaceSnapshot,
} from "../stores/space-store";
import {
  createExpoSqliteAdapter,
  retainOnlyReplicaDatabase,
} from "./sqlite-adapter";

const SQLITE_MIME_TYPE = "application/vnd.sqlite3";
let activeUserId: string | null = null;
let suspendedUserId: string | null = null;
let activeSpaceId: string | null = null;
let activeSpaceEpoch = -1;
let suspendedSpaceId: string | null = null;

function localDbName(userId: string, spaceId = activeSpaceId): string {
  const scope =
    spaceId && spaceId !== userId
      ? `-space-${encodeURIComponent(spaceId)}`
      : "";
  return `liaoran-local-db-${encodeURIComponent(userId)}${scope}-v1.sqlite3`;
}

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

let replicaLeaseHeld = false;
let replicaTakeoverQueued = false;

function holdReplicaLeaseForever(): Promise<never> {
  replicaLeaseHeld = true;
  return new Promise<never>(() => {});
}

async function acquireReplicaLease(): Promise<boolean> {
  if (replicaLeaseHeld) return true;
  const locks = webLocks();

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

      .catch(() => resolve(true));
  });
}

function scheduleReplicaTakeover(): void {
  const locks = webLocks();
  if (!locks || replicaTakeoverQueued || replicaLeaseHeld) return;
  replicaTakeoverQueued = true;
  void locks
    .request(REPLICA_WEB_LOCK, {}, (lock) => {
      replicaTakeoverQueued = false;
      if (!lock) return;
      if (!activeUserId) {
        return;
      }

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

let scopedRuntime = createLocalFirstSyncRuntime({
  api: apiForSpace(getSpaceSnapshot()),
  db: localDb,
});

export const offlineRuntime: typeof scopedRuntime = {
  get status() {
    return scopedRuntime.status;
  },
  pull: () => scopedRuntime.pull(),
  enqueueChanges: (changes) => {
    if (!canWriteSpace())
      return Promise.reject(new Error("This team is read-only"));
    return scopedRuntime.enqueueChanges(changes);
  },
  requestDrain: () => scopedRuntime.requestDrain(),
  reconcile: (options) => scopedRuntime.reconcile(options),
  notifyWsConnected: () => scopedRuntime.notifyWsConnected(),
  start: () => scopedRuntime.start(),
  stop: () => scopedRuntime.stop(),
  clear: () => scopedRuntime.clear(),
};

export function getOfflineSession(): number {
  return bootSession;
}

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

    await retainOnlyReplicaDatabase(
      bootDbName,
      `liaoran-local-db-${encodeURIComponent(activeUserId!)}-`,
    ).catch(() => undefined);
    if (session !== bootSession) return;
    await offlineRuntime.start();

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
  await localDb.pauseSync();
  await localDb.close().catch(() => undefined);
}

export async function bindOfflineUser(userId: string): Promise<void> {
  if (!userId) throw new Error("Offline replica user is required");
  await bindSpaceAccount(userId);
  const snapshot = getSpaceSnapshot();
  if (snapshot.userId !== userId)
    throw new Error("The signed-in account has changed");
  const spaceId = snapshot.space?.id ?? userId;
  if (
    activeUserId !== userId ||
    activeSpaceId !== spaceId ||
    activeSpaceEpoch !== snapshot.epoch
  ) {
    await stopOffline();
    await localDb.unload();
    activeUserId = userId;
    activeSpaceId = spaceId;
    activeSpaceEpoch = snapshot.epoch;
    scopedRuntime = createLocalFirstSyncRuntime({
      api: apiForSpace(snapshot),
      db: localDb,
    });
  }
  suspendedUserId = null;
  suspendedSpaceId = null;
  await bootOffline();
}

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
  suspendedSpaceId = activeSpaceId;
  activeSpaceId = null;
  return { userId, wasActive: true };
}

export async function clearOfflineState(options?: {
  clearSuspendedUserId?: string | null;
}): Promise<void> {
  if (!(await acquireReplicaLease())) {
    await stopOffline();
    activeUserId = null;
    suspendedUserId = null;
    return;
  }

  if (!activeUserId) {
    const userId = suspendedUserId;
    if (!userId || options?.clearSuspendedUserId !== userId) {
      suspendedUserId = null;
      await localDb.unload();
      return;
    }

    activeUserId = userId;
    activeSpaceId = suspendedSpaceId;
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
  activeSpaceId = null;
  suspendedUserId = null;
  suspendedSpaceId = null;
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
    const blob = new Blob([bytes as BlobPart], { type: SQLITE_MIME_TYPE });
    return {
      filename,
      mimeType: SQLITE_MIME_TYPE,
      uri: URL.createObjectURL(blob),
    };
  }
  const file = new File(Paths.cache, filename);
  file.create({ intermediates: true, overwrite: true });
  await file.write(bytes);
  return {
    filename,
    mimeType: SQLITE_MIME_TYPE,
    uri: file.uri,
  };
}
