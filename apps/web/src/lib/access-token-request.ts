import { deviceTimezone, TIMEZONE_HEADER } from "@liaoran/shared";
import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { useUiStore } from "@/stores/ui";

export function requestAccessToken(signal?: AbortSignal): Promise<Response> {
  return fetch("/api/auth/access-token", {
    method: "POST",
    credentials: "include",
    ...(signal ? { signal } : {}),
    headers: {
      [LOCALE_HEADER]: useUiStore.getState().locale,
      [TIMEZONE_HEADER]: deviceTimezone(),
    },
  });
}
