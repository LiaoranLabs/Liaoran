import {
  createHttpClient,
  deviceTimezone,
  TIMEZONE_HEADER,
} from "@liaoran/shared";
import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { throwIfAborted } from "@liaoran/shared/util/abort";
import { getAccessSession } from "@/lib/access-session";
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
    throwIfAborted(signal);
    const { session } = await getAccessSession(true);
    throwIfAborted(signal);
    return session !== null;
  },
});
