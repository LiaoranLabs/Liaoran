import { useSyncExternalStore } from "react";

import type {
  SyncStatusSnapshot,
  SyncStatusStore,
} from "../offline/sync-status";


export function useSyncStatus(store: SyncStatusStore): SyncStatusSnapshot {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
