import { createHttpClient, type HttpClient } from "@liaoran/shared/http";
import { getPreferredLocale, isLocale } from "@liaoran/shared/locales";
import { refreshAccessToken } from "../auth/access-token";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import * as SecureStore from "../lib/secure-storage";
import {
  pauseApiRequests,
  runApiRequest,
  waitForApiRequestsResumed,
  type ApiRequestPauseLease,
} from "./request-gate";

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
function createRawApi(
  signal: AbortSignal,
  refreshOnUnauthorized: boolean,
): HttpClient {
  return createHttpClient({
    baseUrl: `${CLOUD_URL}/api`,
    fetchImpl: (input, init) => fetch(input, { ...init, signal }),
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
    on401: refreshOnUnauthorized
      ? () => refreshAccessToken(signal)
      : undefined,
  });
}

function wrapApi(
  run: <T>(request: (signal: AbortSignal) => Promise<T>) => Promise<T>,
  refreshOnUnauthorized: boolean,
): HttpClient {
  return {
    get: <T>(path: string) =>
      run((signal) =>
        createRawApi(signal, refreshOnUnauthorized).get<T>(path),
      ),
    getText: (path: string) => {
      return run((signal) => {
        const rawApi = createRawApi(signal, refreshOnUnauthorized);
        if (!rawApi.getText) {
          return Promise.reject(new Error("HTTP text fetch is unavailable"));
        }
        return rawApi.getText(path);
      });
    },
    post: <T>(path: string, data?: unknown) =>
      run((signal) =>
        createRawApi(signal, refreshOnUnauthorized).post<T>(path, data),
      ),
    patch: <T>(path: string, data?: unknown) =>
      run((signal) =>
        createRawApi(signal, refreshOnUnauthorized).patch<T>(path, data),
      ),
    put: <T>(path: string, data?: unknown) =>
      run((signal) =>
        createRawApi(signal, refreshOnUnauthorized).put<T>(path, data),
      ),
    delete: <T>(path: string, data?: unknown) =>
      run((signal) =>
        createRawApi(signal, refreshOnUnauthorized).delete<T>(path, data),
      ),
  };
}

export const api: HttpClient = wrapApi(runApiRequest, true);

// Ownership-sensitive one-shot operations should fail on 401 instead of
// refreshing through whatever session happens to be persisted at that moment.
export const apiWithoutAuthRefresh: HttpClient = wrapApi(runApiRequest, false);

export function apiForAuthTransition(lease: ApiRequestPauseLease): HttpClient {
  return wrapApi((request) => lease.run(request), false);
}

export { pauseApiRequests, waitForApiRequestsResumed };
