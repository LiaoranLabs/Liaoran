import {
  createLocalDb,
  createLocalFirstSyncRuntime,
} from "@liaoran/shared";
import { AppState } from "react-native";

import { api } from "../api/client";
import { createExpoSqliteAdapter } from "./sqlite-adapter";

const LOCAL_DB_NAME = "liaoran-local-db-device-v1.sqlite3";

export const localDb = createLocalDb({
  adapter: createExpoSqliteAdapter({ databaseName: LOCAL_DB_NAME }),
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

export function bootOffline(): Promise<void> {
  bootPromise ??= (async () => {
    await offlineRuntime.start();
    AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        void localDb.flush().catch(() => undefined);
      }
      if (state === "active") {
        offlineRuntime.reconcile();
      }
    });
  })();
  return bootPromise;
}

export async function clearOfflineState(): Promise<void> {
  await offlineRuntime.clear();
}

export async function resyncOfflineData(): Promise<void> {
  offlineRuntime.stop();
  await offlineRuntime.clear();
  await offlineRuntime.start();
}
