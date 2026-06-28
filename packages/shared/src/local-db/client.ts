import type { LocalFirstSyncRuntime } from "./sync-runtime.ts";
import type { LocalDb } from "./types.ts";

export interface LocalFirstClient {
  db: LocalDb;
  sync: LocalFirstSyncRuntime;
}

export function createLocalFirstClient({
  db,
  sync,
}: LocalFirstClient): LocalFirstClient {
  return { db, sync };
}
