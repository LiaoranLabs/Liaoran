import {
  createLocalDb,
  createLocalFirstSyncRuntime,
} from "@liaoran/shared";

import { api } from "@/api/client";
import { clearCachedSession, readCachedSession } from "@/lib/session-cache";
import { createWebSqliteAdapter } from "./sqlite-adapter";

const LOCAL_DB_VERSION = 1;

let activeUserId = readCachedSession()?.userId ?? "anonymous";

function buildLocalDbKey(userId: string): string {
  return `liaoran-local-db-${encodeURIComponent(userId)}-v${LOCAL_DB_VERSION}.sqlite3`;
}

export const localDb = createLocalDb({
  adapter: createWebSqliteAdapter({
    databaseName: () => buildLocalDbKey(activeUserId),
  }),
});

export const offlineRuntime = createLocalFirstSyncRuntime({
  api,
  db: localDb,
  clientId: "web",
});

export async function bindOfflineSession(userId: string): Promise<void> {
  if (activeUserId === userId) return;
  await localDb.close().catch(() => undefined);
  activeUserId = userId;
  await localDb.restore().catch(() => undefined);
  offlineRuntime.reconcile();
}

export async function bootOffline(): Promise<void> {
  await offlineRuntime.start();
  window.addEventListener("pagehide", () => {
    void localDb.flush().catch(() => undefined);
  });
}

export async function clearOfflineState(): Promise<void> {
  clearCachedSession();
  await offlineRuntime.clear();
}
