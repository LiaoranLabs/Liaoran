import { useSyncExternalStore } from "react";

import type {
  SyncStatusSnapshot,
  SyncStatusStore,
} from "../offline/sync-status";

/**
 * Subscribes a component to the offline sync status (online flag,
 * pending mutation count, syncing spinner state). The store is owned
 * by the app's offline runtime singleton.
 */
export function useSyncStatus(store: SyncStatusStore): SyncStatusSnapshot {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
