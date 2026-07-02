export type AuthRedirectState = {
  redirectTo?: string;
};

const APEX_WEB_ORIGIN = "https://liaoran.com";
const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";
const APEX_WEB_CALLBACK_URL = `${APEX_WEB_ORIGIN}/auth/callback`;

const MOBILE_USER_AGENT =
  /Android.*Mobile|BlackBerry|iPhone|iPod|IEMobile|Mobile|Opera Mini|Windows Phone/i;

export function getRequestedPath(pathname: string, search = "", hash = "") {
  return `${pathname}${search}${hash}`;
}

export function getPostAuthDestination(state: unknown) {
  if (!state || typeof state !== "object") {
    return "/inbox";
  }

  const redirectTo = (state as AuthRedirectState).redirectTo;

  if (typeof redirectTo !== "string") {
    return "/inbox";
  }

  if (!redirectTo.startsWith("/") || redirectTo.startsWith("//")) {
    return "/inbox";
  }

  return redirectTo;
}

const NATIVE_CALLBACK_URL = "liaoran://auth/callback";
const MOBILE_WEB_INBOX_URL = `${MOBILE_WEB_ORIGIN}/inbox`;

function getTrustedLoginCallbackURL(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get("native") !== "1") return null;
  const callbackURL = params.get("callbackURL");
  if (callbackURL === NATIVE_CALLBACK_URL) return NATIVE_CALLBACK_URL;
  return null;
}

export function isMobileUserAgent(
  userAgent: string | null | undefined,
): boolean {
  return !!userAgent && MOBILE_USER_AGENT.test(userAgent);
}

// Mobile browsers complete OAuth on the apex auth host first; the cloud
// /auth/callback route then finishes directly on m.liaoran.com/inbox.
export function getSocialAuthCallbackURL(
  state: unknown,
  userAgent: string,
  search = "",
): string {
  const explicitCallbackURL = getTrustedLoginCallbackURL(search);
  if (explicitCallbackURL) return explicitCallbackURL;
  return isMobileUserAgent(userAgent)
    ? APEX_WEB_CALLBACK_URL
    : getPostAuthDestination(state);
}

export function getMobileWebAuthCallbackFallbackURL({
  origin,
  pathname,
  userAgent,
}: {
  origin: string;
  pathname: string;
  userAgent: string;
}): string | null {
  if (origin !== APEX_WEB_ORIGIN) return null;
  if (pathname !== "/auth/callback" && pathname !== "/auth/callback/") {
    return null;
  }
  return isMobileUserAgent(userAgent) ? MOBILE_WEB_INBOX_URL : null;
}
