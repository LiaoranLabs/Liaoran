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
    try {
      getStorage()?.setItem(key, value);
    } catch {
      // Quota exceeded — drop the snapshot write; the outbox save path
      // will surface the same failure and the app stays online-only.
    }
  },
  async removeItem(key) {
    getStorage()?.removeItem(key);
  },
};
