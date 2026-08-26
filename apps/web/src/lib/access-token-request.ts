import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { useUiStore } from "@/stores/ui";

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
