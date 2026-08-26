import { createHttpClient, type HttpClient } from "@liaoran/shared/http";
import { refreshAccessToken } from "../auth/access-token";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import { getStoredLocalePreference } from "../lib/locale-preference";
import {
  pauseApiRequests,
  runApiRequest,
  waitForApiRequestsResumed,
  type ApiRequestPauseLease,
} from "./request-gate";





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
        getStoredLocalePreference(),
      ]);
      return {
        ...init,
        headers: {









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



export const apiWithoutAuthRefresh: HttpClient = wrapApi(runApiRequest, false);

export function apiForAuthTransition(lease: ApiRequestPauseLease): HttpClient {
  return wrapApi((request) => lease.run(request), false);
}

export { pauseApiRequests, waitForApiRequestsResumed };
