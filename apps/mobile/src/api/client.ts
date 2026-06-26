import { createHttpClient, type HttpClient } from "@liaoran/shared/http";
import { getPreferredLocale, isLocale } from "@liaoran/shared/locales";
import { refreshAccessToken } from "../auth/access-token";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import * as SecureStore from "../lib/secure-storage";

const LOCALE_STORAGE_KEY = "liaoran-mobile-locale";

// Paths whose response is a collection (Array<T>). Pre-login GETs to
// these short-circuit to [] so the TanStack DB collections that fire
// startSyncImmediate() at module load don't fill the console with 401
// noise while the user is still on the login screen.
const COLLECTION_GET_PATHS = ["/tasks", "/projects", "/labels", "/sections"];

function isCollectionGet(path: string): boolean {
  const base = path.split("?")[0];
  return COLLECTION_GET_PATHS.includes(base);
}

async function getRequestLocale(): Promise<string> {
  const stored = await SecureStore.getItemAsync(LOCALE_STORAGE_KEY).catch(
    () => null,
  );
  if (stored && isLocale(stored)) return stored;
  try {
    return getPreferredLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return "en";
  }
}

// baseUrl includes /api so callers use root-relative paths
// (`/tasks`, `/users/me`) matching apps/web's convention and the
// shared collection factories. The cloud's worker mounts every
// non-system route under /api.
const rawApi = createHttpClient({
  baseUrl: `${CLOUD_URL}/api`,
  requestInterceptor: async (init) => {
    const [accessToken, locale] = await Promise.all([
      tokens.getAccessToken(),
      getRequestLocale(),
    ]);
    return {
      ...init,
      headers: {
        // Better-Auth's CSRF middleware on /sign-in/email and
        // /sign-up/email validates Origin against trustedOrigins as
        // soon as the request carries a cookie. RN's NSURLSession
        // shares its cookie jar across runs, so a stale auth cookie
        // from a prior session is enough to force-validate, and the
        // request would otherwise arrive with no Origin → 403.
        // `liaoran://` is whitelisted in trustedOrigins (added for
        // the OAuth deep-link), so claiming it here satisfies the
        // check without weakening web's protections.
        Origin: "liaoran://",
        ...init.headers,
        "x-liaoran-locale": locale,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
    };
  },
  on401: refreshAccessToken,
});

export const api: HttpClient = {
  get: async <T>(path: string): Promise<T> => {
    if (isCollectionGet(path) && !(await tokens.getAccessToken())) {
      return [] as unknown as T;
    }
    return rawApi.get<T>(path);
  },
  post: <T>(path: string, data?: unknown) => rawApi.post<T>(path, data),
  patch: <T>(path: string, data?: unknown) => rawApi.patch<T>(path, data),
  put: <T>(path: string, data?: unknown) => rawApi.put<T>(path, data),
  delete: <T>(path: string) => rawApi.delete<T>(path),
};
