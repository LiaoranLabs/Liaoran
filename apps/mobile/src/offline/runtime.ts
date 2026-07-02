import {
  createLocalDb,
  createLocalFirstSyncRuntime,
} from "@liaoran/shared";
import { File, Paths } from "expo-file-system";
import { AppState } from "react-native";

import { api } from "../api/client";
import { createExpoSqliteAdapter } from "./sqlite-adapter";

const LOCAL_DB_NAME = "liaoran-local-db-device-v1.sqlite3";
const SQLITE_MIME_TYPE = "application/vnd.sqlite3";

const sqliteAdapter = createExpoSqliteAdapter({ databaseName: LOCAL_DB_NAME });

export const localDb = createLocalDb({
  adapter: sqliteAdapter,
});

export const offlineRuntime = createLocalFirstSyncRuntime({
  api,
  db: localDb,
  clientId: "mobile",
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
  if (bootPromise) return bootPromise;
  const session = bootSession;
  bootPromise ??= (async () => {
    await offlineRuntime.start();
    if (session !== bootSession) {
      offlineRuntime.stop();
      return;
    }
    appStateSubscription ??= AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        void localDb.flush().catch(() => undefined);
      }
      if (state === "active") {
        offlineRuntime.reconcile();
      }
    });
  })().catch((error) => {
    bootPromise = null;
    throw error;
  });
  return bootPromise;
}

export async function stopOffline(): Promise<void> {
  bootSession += 1;
  bootPromise = null;
  appStateSubscription?.remove();
  appStateSubscription = null;
  offlineRuntime.stop();
  await localDb.close().catch(() => undefined);
}

export async function clearOfflineState(): Promise<void> {
  await offlineRuntime.clear();
}

export async function resyncOfflineData(): Promise<void> {
  offlineRuntime.stop();
  await offlineRuntime.clear();
  await offlineRuntime.start();
}

export async function exportOfflineSqlite(): Promise<{
  filename: string;
  mimeType: string;
  uri: string;
}> {
  await localDb.flush();
  const bytes = await sqliteAdapter.exportDatabase();
  const file = new File(Paths.cache, LOCAL_DB_NAME);
  file.create({ intermediates: true, overwrite: true });
  file.write(bytes);
  return {
    filename: LOCAL_DB_NAME,
    mimeType: SQLITE_MIME_TYPE,
    uri: file.uri,
  };
}
