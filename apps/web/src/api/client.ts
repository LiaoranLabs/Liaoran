import {
  createHttpClient,
  deviceTimezone,
  TIMEZONE_HEADER,
} from "@liaoran/shared";
import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { requestAccessToken } from "@/lib/access-token-request";
import { readCachedSession } from "@/lib/session-cache";
import { useUiStore } from "@/stores/ui";

export const api = createHttpClient({
  baseUrl: "/api",
  requestInterceptor: (init) => ({
    ...init,
    headers: {
      ...init.headers,
      [LOCALE_HEADER]: useUiStore.getState().locale,
      [TIMEZONE_HEADER]: deviceTimezone(),
    },
    credentials: "include",
  }),
  on401: async (signal) => {
    if (!readCachedSession()) return false;
    const response = await requestAccessToken(signal);
    return response.ok;
  },
});
