import { isSafeInternalHref } from "./internal-href";
import {
  APEX_WEB_ORIGIN,
  isMobileViewport,
  MOBILE_WEB_ORIGIN,
} from "./mobile-redirect";

export type AuthRedirectState = {
  redirectTo?: string;
};

export function getRequestedPath(pathname: string, search = "", hash = "") {
  return `${pathname}${search}${hash}`;
}

export function getPostAuthDestination(state: unknown) {
  if (!state || typeof state !== "object") {
    return "/inbox";
  }

  const redirectTo = (state as AuthRedirectState).redirectTo;

  return isSafeInternalHref(redirectTo) ? redirectTo : "/inbox";
}

const NATIVE_CALLBACK_URL = "liaoran://auth/callback";
const MOBILE_WEB_CALLBACK_URL = `${MOBILE_WEB_ORIGIN}/auth/callback`;

function getTrustedLoginCallbackURL(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get("native") !== "1") return null;
  const callbackURL = params.get("callbackURL");
  if (callbackURL === NATIVE_CALLBACK_URL) return NATIVE_CALLBACK_URL;
  return null;
}

export function getSocialAuthCallbackURL(
  state: unknown,
  viewportWidth: number,
  search = "",
  origin = APEX_WEB_ORIGIN,
): string {
  const explicitCallbackURL = getTrustedLoginCallbackURL(search);
  if (explicitCallbackURL) return explicitCallbackURL;
  return origin === APEX_WEB_ORIGIN && isMobileViewport(viewportWidth)
    ? MOBILE_WEB_CALLBACK_URL
    : getPostAuthDestination(state);
}

export function getMobileWebAuthCallbackFallbackURL({
  origin,
  pathname,
  search = "",
  viewportWidth,
}: {
  origin: string;
  pathname: string;
  search?: string;
  viewportWidth: number;
}): string | null {
  if (origin !== APEX_WEB_ORIGIN) return null;
  if (pathname !== "/auth/callback" && pathname !== "/auth/callback/") {
    return null;
  }

  return isMobileViewport(viewportWidth)
    ? `${MOBILE_WEB_CALLBACK_URL}${search}`
    : null;
}
