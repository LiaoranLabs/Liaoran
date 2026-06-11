import type { KeyValueStorage } from "@liaoran/shared";

const DB_NAME = "liaoran-offline";
const STORE = "kv";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexedDB open failed"));
  });
  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexedDB request failed"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return requestToPromise(run(db.transaction(STORE, mode).objectStore(STORE)));
}

/**
 * Minimal IndexedDB-backed key-value store. Backs both the persisted
 * query-cache snapshot and the mutation outbox — localStorage is too
 * small for a full task list and synchronous on the main thread.
 */
export const offlineStorage: KeyValueStorage = {
  async getItem(key) {
    const value = await withStore("readonly", (store) => store.get(key));
    return typeof value === "string" ? value : null;
  },
  async setItem(key, value) {
    await withStore("readwrite", (store) => store.put(value, key));
  },
  async removeItem(key) {
    await withStore("readwrite", (store) => store.delete(key));
  },
};
