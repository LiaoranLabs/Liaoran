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

  if (typeof redirectTo !== "string") {
    return "/inbox";
  }

  if (!redirectTo.startsWith("/") || redirectTo.startsWith("//")) {
    return "/inbox";
  }

  return redirectTo;
}

const MOBILE_WEB_CALLBACK_URL = "https://m.liaoran.com/auth/callback";
const MOBILE_USER_AGENT =
  /Android.*Mobile|BlackBerry|iPhone|iPod|IEMobile|Mobile|Opera Mini|Windows Phone/i;

export function isMobileUserAgent(userAgent: string): boolean {
  return MOBILE_USER_AGENT.test(userAgent);
}

// Mobile browsers complete social login on m.liaoran.com: the cloud appends
// the session token to this trusted callback and the RNW app applies it,
// landing on the mobile web inbox.
export function getSocialAuthCallbackURL(
  state: unknown,
  userAgent: string,
): string {
  return isMobileUserAgent(userAgent)
    ? MOBILE_WEB_CALLBACK_URL
    : getPostAuthDestination(state);
}
