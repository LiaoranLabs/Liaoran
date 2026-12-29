import { createLocalDb, createLocalFirstSyncRuntime } from "@liaoran/shared";

import { api } from "@/api/client";
import { personalApi } from "@/api/client";
import type { SpacesResponse } from "@liaoran/shared";
import {
  assertSpaceWritable,
  getCurrentSpace,
  isSpaceTransitioning,
  pageActorId,
  pinSpaceActor,
  pageSpaceId,
  persistSelectedSpace,
  setCurrentSpaces,
  setSpaceTransitioning,
} from "@/lib/space-session";
import { queryClient } from "@/query-client";
import { hasActiveUploads } from "@/lib/upload-manager";
import { translate } from "@/locales";
import { useUiStore } from "@/stores/ui";
import { clearCachedSession, readCachedSession } from "@/lib/session-cache";
import { switchAccountAfterUnload } from "./account-switch";
import { createWebSqliteAdapter } from "./sqlite-adapter";
import { localSpaceDatabaseName } from "./space-identity";

const LOCAL_DB_VERSION = 1;
const SQLITE_MIME_TYPE = "application/vnd.sqlite3";

let activeUserId = readCachedSession()?.userId ?? "anonymous";
let pagehideListenerBound = false;

function buildLocalDbKey(userId: string): string {
  return localSpaceDatabaseName(userId, pageSpaceId, LOCAL_DB_VERSION);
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

const enqueueChanges = offlineRuntime.enqueueChanges.bind(offlineRuntime);
offlineRuntime.enqueueChanges = (changes) => {
  assertSpaceWritable();
  return enqueueChanges(changes);
};

export async function bindOfflineSession(
  userId: string,
  signal: AbortSignal,
): Promise<void> {
  if (!pinSpaceActor(userId)) {
    persistSelectedSpace(userId, userId);
    window.location.replace("/inbox");
    return;
  }
  if (pageActorId !== userId) persistSelectedSpace(userId, userId);
  const response = await personalApi.get<SpacesResponse>("/spaces", signal);
  signal.throwIfAborted();
  setCurrentSpaces(userId, response);
  if (!getCurrentSpace()) {
    await switchOfflineSpace(userId, userId, true);
    return;
  }
  if (activeUserId !== userId) {
    offlineRuntime.stop();
    await switchAccountAfterUnload({
      unload: () => localDb.unload(),
      switchAccount: () => {
        activeUserId = userId;
      },
      openAccount: () => localDb.restore(),
    });
    signal.throwIfAborted();
  }
  await offlineRuntime.start();
}

export async function switchOfflineSpace(
  userId: string,
  spaceId: string,
  discardCurrent = false,
  destination = "/inbox",
  beforeNavigate?: () => Promise<unknown>,
): Promise<void> {
  if (isSpaceTransitioning()) return;
  if (!discardCurrent && hasActiveUploads())
    throw new Error(
      translate(useUiStore.getState().locale, "spaces.finishUploads"),
    );
  setSpaceTransitioning(true);
  try {
    await localDb.flush();
    offlineRuntime.stop();
    await localDb.pauseSync();
    await queryClient.cancelQueries();
    if (discardCurrent && localDb.getPendingOperationCount() === 0)
      await localDb.clear();
    await localDb.flush();
    await beforeNavigate?.();
    await localDb.unload();
    persistSelectedSpace(userId, spaceId);
    window.location.assign(destination);
  } catch (error) {
    setSpaceTransitioning(false);
    await localDb.restore();
    await offlineRuntime.start();
    throw error;
  }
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
