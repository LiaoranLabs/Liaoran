import {
  createHttpClient,
  deviceTimezone,
  TIMEZONE_HEADER,
  spaceRequestHeaders,
  withSpaceQuery,
  type HttpClientConfig,
} from "@liaoran/shared";
import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { throwIfAborted } from "@liaoran/shared/util/abort";
import { getAccessSession } from "@/lib/access-session";
import { useUiStore } from "@/stores/ui";
import {
  getBoundActorId,
  getRequestSpaceId,
  isSpaceRoleReadOnly,
  pageActorId,
  pageSpaceId,
} from "@/lib/space-session";

const clientConfig: HttpClientConfig = {
  baseUrl: "/api",
  requestInterceptor: (init: RequestInit) => ({
    ...init,
    headers: {
      ...init.headers,
      [LOCALE_HEADER]: useUiStore.getState().locale,
      [TIMEZONE_HEADER]: deviceTimezone(),
    },
    credentials: "include",
  }),
  on401: async (signal?: AbortSignal) => {
    throwIfAborted(signal);
    const { session } = await getAccessSession(true);
    throwIfAborted(signal);
    return (
      session !== null &&
      (!getBoundActorId() || session.user.id === getBoundActorId())
    );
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
