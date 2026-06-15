/**
 * Last-known authenticated session, cached so the app can (a) scope
 * the offline cache per user before the async session fetch resolves
 * and (b) boot into the cached UI when the session endpoint is
 * unreachable offline (the server cookie still authenticates real
 * requests once connectivity returns).
 */

const KEY = "liaoran:session-cache";

export interface CachedSession {
  userId: string;
  name: string | null;
  email: string | null;
  cachedAt: number;
}

export function readCachedSession(): CachedSession | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSession;
    return typeof parsed.userId === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function writeCachedSession(session: {
  userId: string;
  name?: string | null;
  email?: string | null;
}): void {
  try {
    const current = readCachedSession();
    if (current?.userId === session.userId) return;
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        userId: session.userId,
        name: session.name ?? null,
        email: session.email ?? null,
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
