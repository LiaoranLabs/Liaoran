/**
 * Last-known authenticated identity, cached so the app can (a) scope
 * the offline cache per user before the async auth bootstrap resolves
 * and (b) boot into the cached UI when the bootstrap endpoint is
 * unreachable offline.
 */

const KEY = "liaoran:session-cache";

export interface CachedSession {
  userId: string;
  name: string | null;
  email: string | null;
  admin: boolean;
  cachedAt: number;
}

export function readCachedSession(): CachedSession | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSession;
    if (typeof parsed.userId !== "string") return null;
    return {
      ...parsed,
      admin: parsed.admin === true,
    };
  } catch {
    return null;
  }
}

export function writeCachedSession(session: {
  userId: string;
  name?: string | null;
  email?: string | null;
  admin?: boolean;
}): void {
  try {
    const current = readCachedSession();
    const next = {
      userId: session.userId,
      name: session.name ?? null,
      email: session.email ?? null,
      admin: session.admin === true,
    };
    if (
      current?.userId === next.userId &&
      current.name === next.name &&
      current.email === next.email &&
      current.admin === next.admin
    ) {
      return;
    }
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        ...next,
        cachedAt: Date.now(),
      } satisfies CachedSession),
    );
  } catch {
    // Quota/privacy-mode failures just mean no offline boot.
  }
}

export function clearCachedSession(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
