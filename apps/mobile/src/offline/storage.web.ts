import type { KeyValueStorage } from "@liaoran/shared";

// RNW build: expo-file-system has no browser backend, so the offline
// snapshot + outbox live in localStorage (same pattern as
// secure-storage.web.ts).

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export const offlineStorage: KeyValueStorage = {
  async getItem(key) {
    return getStorage()?.getItem(key) ?? null;
  },
  async setItem(key, value) {
    const storage = getStorage();
    if (!storage) throw new Error("localStorage unavailable");
    storage.setItem(key, value);
  },
  async removeItem(key) {
    getStorage()?.removeItem(key);
  },
};
