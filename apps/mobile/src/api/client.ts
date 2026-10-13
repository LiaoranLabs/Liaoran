import { createHttpClient, type HttpClient } from "@liaoran/shared/http";
import { throwIfAborted } from "@liaoran/shared/util/abort";
import { deviceTimezone, TIMEZONE_HEADER } from "@liaoran/shared/util/timezone";
import { refreshAccessToken } from "../auth/access-token";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import { getStoredLocalePreference } from "../lib/locale-preference";
import {
  pauseApiRequests,
  runApiRequest,
  runApiRequestWithSignal,
  runApiStreamRequest,
  waitForApiRequestsResumed,
  type ApiRequestPauseLease,
} from "./request-gate";

function createRawApi(
  signal: AbortSignal,
  refreshOnUnauthorized: boolean,
): HttpClient {
  return createHttpClient({
    baseUrl: `${CLOUD_URL}/api`,
    fetchImpl: (input, init) => {
      throwIfAborted(signal);
      return fetch(input, { ...init, signal });
    },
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
          [TIMEZONE_HEADER]: deviceTimezone(),
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
      };
    },
    on401: refreshOnUnauthorized ? () => refreshAccessToken(signal) : undefined,
  });
}

function wrapApi(
  run: <T>(request: (signal: AbortSignal) => Promise<T>) => Promise<T>,
  refreshOnUnauthorized: boolean,
): HttpClient {
  const withApi = <T>(
    signal: AbortSignal | undefined,
    request: (rawApi: HttpClient, signal: AbortSignal) => Promise<T>,
  ) =>
    runApiRequestWithSignal(
      (requestSignal) =>
        request(
          createRawApi(requestSignal, refreshOnUnauthorized),
          requestSignal,
        ),
      signal,
      run,
    );
  return {
    get: <T>(path: string, signal?: AbortSignal) =>
      withApi(signal, (rawApi, requestSignal) =>
        rawApi.get<T>(path, requestSignal),
      ),
    getText: (path: string, signal?: AbortSignal) => {
      return withApi(signal, (rawApi, requestSignal) => {
        if (!rawApi.getText) {
          return Promise.reject(new Error("HTTP text fetch is unavailable"));
        }
        return rawApi.getText(path, requestSignal);
      });
    },
    getStream: (path, signal) =>
      runApiStreamRequest(
        async (requestSignal) => {
          const rawApi = createRawApi(requestSignal, refreshOnUnauthorized);
          if (!rawApi.getStream)
            throw new Error("HTTP streaming is unavailable");
          return rawApi.getStream(path, requestSignal);
        },
        signal,
        run,
      ),
    post: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      withApi(signal, (rawApi, requestSignal) =>
        rawApi.post<T>(path, data, requestSignal),
      ),
    patch: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      withApi(signal, (rawApi, requestSignal) =>
        rawApi.patch<T>(path, data, requestSignal),
      ),
    put: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      withApi(signal, (rawApi, requestSignal) =>
        rawApi.put<T>(path, data, requestSignal),
      ),
    delete: <T>(path: string, data?: unknown, signal?: AbortSignal) =>
      withApi(signal, (rawApi, requestSignal) =>
        rawApi.delete<T>(path, data, requestSignal),
      ),
  };
}

export const api: HttpClient = wrapApi(runApiRequest, true);

export const apiWithoutAuthRefresh: HttpClient = wrapApi(runApiRequest, false);

export function apiForAuthTransition(lease: ApiRequestPauseLease): HttpClient {
  return wrapApi((request) => lease.run(request), false);
}

export { pauseApiRequests, waitForApiRequestsResumed };
