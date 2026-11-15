import { createHttpClient, type HttpClient } from "@liaoran/shared/http";
import { throwIfAborted } from "@liaoran/shared/util/abort";
import { deviceTimezone, TIMEZONE_HEADER } from "@liaoran/shared/util/timezone";
import { refreshAccessToken } from "../auth/access-token";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import {
  getSpaceHeaders,
  getSpaceSnapshot,
  type MobileSpaceSnapshot,
} from "../stores/space-store";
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
  scope: MobileSpaceSnapshot | null,
): HttpClient {
  return createHttpClient({
    baseUrl: `${CLOUD_URL}/api`,
    headers: scope ? getSpaceHeaders(scope) : {},
    readOnly: scope?.space?.role === "viewer",
    fetchImpl: (input, init) => {
      throwIfAborted(signal);
      return fetch(input, { ...init, signal });
    },
    requestInterceptor: async (init) => {
      const [accessToken, locale] = await Promise.all([
        tokens.getAccessToken(),
        getStoredLocalePreference(),
      ]);
      if (scope?.userId && scope.userId !== getSpaceSnapshot().userId) {
        throw new Error("The signed-in account has changed");
      }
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
  getScope: () => MobileSpaceSnapshot | null = getSpaceSnapshot,
): HttpClient {
  const withApi = <T>(
    signal: AbortSignal | undefined,
    request: (rawApi: HttpClient, signal: AbortSignal) => Promise<T>,
  ) => {
    const scope = getScope();
    return runApiRequestWithSignal(
      (requestSignal) =>
        request(
          createRawApi(requestSignal, refreshOnUnauthorized, scope),
          requestSignal,
        ),
      signal,
      run,
    );
  };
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
    getStream: (path, signal) => {
      const scope = getScope();
      return runApiStreamRequest(
        async (requestSignal) => {
          const rawApi = createRawApi(
            requestSignal,
            refreshOnUnauthorized,
            scope,
          );
          if (!rawApi.getStream)
            throw new Error("HTTP streaming is unavailable");
          return rawApi.getStream(path, requestSignal);
        },
        signal,
        run,
      );
    },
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

export const personalApi: HttpClient = wrapApi(runApiRequest, true, () => null);

export const apiWithoutAuthRefresh: HttpClient = wrapApi(
  runApiRequest,
  false,
  () => null,
);

export function apiForSpace(scope: MobileSpaceSnapshot): HttpClient {
  return wrapApi(runApiRequest, true, () => scope);
}

export function apiForAuthTransition(lease: ApiRequestPauseLease): HttpClient {
  return wrapApi(
    (request) => lease.run(request),
    false,
    () => null,
  );
}

export { pauseApiRequests, waitForApiRequestsResumed };
