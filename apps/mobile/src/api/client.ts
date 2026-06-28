import { createHttpClient, type HttpClient } from "@liaoran/shared/http";
import { getPreferredLocale, isLocale } from "@liaoran/shared/locales";
import { refreshAccessToken } from "../auth/access-token";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import * as SecureStore from "../lib/secure-storage";

const LOCALE_STORAGE_KEY = "liaoran-mobile-locale";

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
// shared HTTP client. The cloud's worker mounts every non-system
// route under /api.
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
  get: <T>(path: string) => rawApi.get<T>(path),
  getText: (path: string) => {
    if (!rawApi.getText) {
      return Promise.reject(new Error("HTTP text fetch is unavailable"));
    }
    return rawApi.getText(path);
  },
  post: <T>(path: string, data?: unknown) => rawApi.post<T>(path, data),
  patch: <T>(path: string, data?: unknown) => rawApi.patch<T>(path, data),
  put: <T>(path: string, data?: unknown) => rawApi.put<T>(path, data),
  delete: <T>(path: string) => rawApi.delete<T>(path),
};
