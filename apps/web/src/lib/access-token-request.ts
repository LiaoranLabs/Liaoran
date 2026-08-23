import { useUiStore } from "@/stores/ui";

const LOCALE_HEADER = "x-liaoran-locale";

/** Direct access-token exchanges bypass the regular API interceptor. */
export function requestAccessToken(): Promise<Response> {
  return fetch("/api/auth/access-token", {
    method: "POST",
    credentials: "include",
    headers: {
      [LOCALE_HEADER]: useUiStore.getState().locale,
    },
  });
}
