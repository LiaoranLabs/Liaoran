import { createHttpClient } from "@liaoran/shared";
import { readCachedSession } from "@/lib/session-cache";
import { useUiStore } from "@/stores/ui";

export const api = createHttpClient({
  baseUrl: "/api",
  requestInterceptor: (init) => ({
    ...init,
    headers: {
      ...init.headers,
      "x-liaoran-locale": useUiStore.getState().locale,
    },
    credentials: "include",
  }),
  on401: async () => {
    if (!readCachedSession()) return false;
    const response = await fetch("/api/auth/access-token", {
      method: "POST",
      credentials: "include",
    });
    return response.ok;
  },
});
