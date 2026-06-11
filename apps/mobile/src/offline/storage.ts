import { Directory, File, Paths } from "expo-file-system";
import type { KeyValueStorage } from "@liaoran/shared";

// Native storage for the offline snapshot + mutation outbox. Documents
// directory (not cache) — the OS must not evict queued mutations. The
// web (RNW) build uses storage.web.ts because expo-file-system has no
// browser backend.

const DIR_NAME = "liaoran-offline";

function dir(): Directory {
  const directory = new Directory(Paths.document, DIR_NAME);
  if (!directory.exists) directory.create({ idempotent: true });
  return directory;
}

function fileFor(key: string): File {
  return new File(dir(), `${encodeURIComponent(key)}.json`);
}

export const offlineStorage: KeyValueStorage = {
  async getItem(key) {
    try {
      const file = fileFor(key);
      if (!file.exists) return null;
      return await file.text();
    } catch {
      return null;
    }
  },
  async setItem(key, value) {
    fileFor(key).write(value);
  },
  async removeItem(key) {
    try {
      const file = fileFor(key);
      if (file.exists) file.delete();
    } catch {
      // Already gone or inaccessible — nothing to remove.
    }
  },
};
