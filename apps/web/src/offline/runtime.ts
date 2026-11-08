import { createLocalDb, createLocalFirstSyncRuntime } from "@liaoran/shared";

import { api } from "@/api/client";
import { clearCachedSession, readCachedSession } from "@/lib/session-cache";
import { switchAccountAfterUnload } from "./account-switch";
import { createWebSqliteAdapter } from "./sqlite-adapter";

const LOCAL_DB_VERSION = 1;
const SQLITE_MIME_TYPE = "application/vnd.sqlite3";

let activeUserId = readCachedSession()?.userId ?? "anonymous";
let pagehideListenerBound = false;

function buildLocalDbKey(userId: string): string {
  return `liaoran-local-db-${encodeURIComponent(userId)}-v${LOCAL_DB_VERSION}.sqlite3`;
}

const sqliteAdapter = createWebSqliteAdapter({
  databaseName: () => buildLocalDbKey(activeUserId),
});

export const localDb = createLocalDb({
  adapter: sqliteAdapter,
});

export const offlineRuntime = createLocalFirstSyncRuntime({
  api,
  db: localDb,
});

export async function bindOfflineSession(userId: string): Promise<void> {
  if (activeUserId !== userId) {
    offlineRuntime.stop();
    await switchAccountAfterUnload({
      unload: () => localDb.unload(),
      switchAccount: () => {
        activeUserId = userId;
      },
      openAccount: () => localDb.restore(),
    });
  }
  await offlineRuntime.start();
}

export async function bootOffline(): Promise<void> {
  await localDb.restore();
  if (!pagehideListenerBound) {
    pagehideListenerBound = true;
    window.addEventListener("pagehide", () => {
      void localDb.flush().catch(() => undefined);
    });
  }
}

export async function clearOfflineState(): Promise<void> {
  offlineRuntime.stop();
  clearCachedSession();
  await offlineRuntime.clear();
  await localDb.unload();
  activeUserId = "anonymous";
}

export async function resetOfflineCacheForReload(
  userId: string,
): Promise<void> {
  offlineRuntime.stop();
  if (activeUserId !== userId) {
    await switchAccountAfterUnload({
      unload: () => localDb.unload(),
      switchAccount: () => {
        activeUserId = userId;
      },
      openAccount: async () => undefined,
    });
  }
  await offlineRuntime.clear();
  await localDb.unload();
}

export async function exportOfflineSqlite(): Promise<{
  bytes: Uint8Array<ArrayBuffer>;
  filename: string;
  mimeType: string;
}> {
  await localDb.flush();
  return {
    bytes: await sqliteAdapter.exportDatabase(),
    filename: buildLocalDbKey(activeUserId),
    mimeType: SQLITE_MIME_TYPE,
  };
}
