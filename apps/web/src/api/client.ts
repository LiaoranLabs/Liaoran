import {
  ApiError,
  createHttpClient,
  deviceTimezone,
  TIMEZONE_HEADER,
  spaceRequestHeaders,
  withSpaceQuery,
  type HttpClientConfig,
} from "@liaoran/shared";
import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { throwIfAborted } from "@liaoran/shared/util/abort";
import { getAccessSession, getRequestAccessSession } from "@/lib/access-session";
import type { ProtectedSession } from "@/lib/session-context";
import { useUiStore } from "@/stores/ui";
import {
  getBoundActorId,
  getRequestSpaceId,
  isSpaceRoleReadOnly,
  pageActorId,
  pageSpaceId,
} from "@/lib/space-session";

function matchesActor(session: ProtectedSession | null): boolean {
  const actorId = getBoundActorId();
  return session !== null && (!actorId || session.user.id === actorId);
}

const clientConfig: HttpClientConfig = {
  baseUrl: "/api",
  requestInterceptor: async (init) => {
    const access = await getRequestAccessSession();
    throwIfAborted(init.signal);
    if (access && !matchesActor(access.session))
      throw new ApiError("Unauthorized", 401, {});
    return {
      ...init,
      headers: {
        ...init.headers,
        [LOCALE_HEADER]: useUiStore.getState().locale,
        [TIMEZONE_HEADER]: deviceTimezone(),
      },
      credentials: "include",
    };
  },
  on401: async (signal?: AbortSignal) => {
    throwIfAborted(signal);
    const { session } = await getAccessSession(true);
    throwIfAborted(signal);
    return matchesActor(session);
  },
};

export const personalApi = createHttpClient(clientConfig);
export const api = createHttpClient({
  ...clientConfig,
  headers: spaceRequestHeaders(pageSpaceId ?? pageActorId),
  requestInterceptor: async (init) => {
    const request = await clientConfig.requestInterceptor!(init);
    return {
      ...request,
      headers: {
        ...request.headers,
        ...spaceRequestHeaders(getRequestSpaceId()),
      },
    };
  },
  readOnly: isSpaceRoleReadOnly,
});

export const scopedUrl = (url: string) =>
  withSpaceQuery(url, getRequestSpaceId());
export const scopedHeaders = () => spaceRequestHeaders(getRequestSpaceId());
