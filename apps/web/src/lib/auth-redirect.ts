export type AuthRedirectState = {
  redirectTo?: string;
};

const APEX_WEB_ORIGIN = "https://liaoran.com";
const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";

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
const MOBILE_WEB_CALLBACK_URL = `${MOBILE_WEB_ORIGIN}/auth/callback`;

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

// Mobile browsers complete OAuth against the auth origin, but the
// callbackURL points STRAIGHT at the m-origin callback route: the
// cloud's session-append hook trusts it and attaches ?token&userId,
// and the RNW app stores them in its own origin's storage — token
// storage is per-origin, so any handoff that drops the query strands
// the user. (The apex /auth/callback forwarder stays server-side as a
// transitional net for flows started before this deploy.)
export function getSocialAuthCallbackURL(
  state: unknown,
  userAgent: string,
  search = "",
): string {
  const explicitCallbackURL = getTrustedLoginCallbackURL(search);
  if (explicitCallbackURL) return explicitCallbackURL;
  return isMobileUserAgent(userAgent)
    ? MOBILE_WEB_CALLBACK_URL
    : getPostAuthDestination(state);
}

export function getMobileWebAuthCallbackFallbackURL({
  origin,
  pathname,
  search = "",
  userAgent,
}: {
  origin: string;
  pathname: string;
  search?: string;
  userAgent: string;
}): string | null {
  if (origin !== APEX_WEB_ORIGIN) return null;
  if (pathname !== "/auth/callback" && pathname !== "/auth/callback/") {
    return null;
  }
  // Preserve ?token&userId — the m-origin callback route consumes them;
  // dropping the query strands the RNW app without credentials.
  return isMobileUserAgent(userAgent)
    ? `${MOBILE_WEB_CALLBACK_URL}${search}`
    : null;
}
