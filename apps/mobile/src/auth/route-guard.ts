import { APEX_LOGIN_URL } from "./web-login";

export type AuthRouteStatus = "checking" | "signed-in" | "signed-out";
export type AuthRouteDecision = "allow" | "loading" | "redirect-login";
const ROOT_LOGIN_ROUTE = "/(auth)/login";
export type RootAuthDestination =
  | { type: "loading" }
  | { type: "internal"; href: typeof POST_LOGIN_ROUTE | typeof ROOT_LOGIN_ROUTE }
  | { type: "external"; href: string };

// Product-wide post-login landing route — matches liaoran.com's /inbox
// post-auth default so web and app agree on where login ends.
export const POST_LOGIN_ROUTE = "/(tabs)/inbox";
// Signed-out RNW visitors go to the apex LOGIN page, not the marketing
// home: the landing page routes signed-in-looking mobile visitors back
// here (off a cross-origin-invisible localStorage cache that a logout
// on THIS origin cannot clear), so bouncing to the home page created a
// redirect loop that never reached a login form.
const APEX_WEB_HOME_URL = "https://liaoran.com/";

export function getAuthRouteKey(segments: readonly string[]): string {
  return segments.join("/");
}

export function isAuthOnlyPublicRoute(segments: readonly string[]): boolean {
  const [first, second] = segments;
  return first === "(auth)" || (first === "auth" && second === "callback");
}

export function isPublicAuthRoute(segments: readonly string[]): boolean {
  return segments.length === 0 || isAuthOnlyPublicRoute(segments);
}

export function decideAuthRoute({
  segments,
  status,
  checkedRouteKey,
}: {
  segments: readonly string[];
  status: AuthRouteStatus;
  checkedRouteKey: string | null;
}): AuthRouteDecision {
  if (isPublicAuthRoute(segments)) return "allow";
  if (status === "checking") return "loading";

  // Once signed in, the access token is global — navigating between protected
  // routes/tabs must NOT re-gate and flash the loading overlay. The route
  // key changes per tab (e.g. "(tabs)/today" vs "(tabs)/inbox"), so the
  // old `checkedRouteKey !== routeKey` check re-fired "loading" on every
  // single tab switch.
  if (status === "signed-in") return "allow";

  // Signed out: redirect only once we've actually checked THIS route;
  // otherwise wait while a freshly visited route resolves.
  const routeKey = getAuthRouteKey(segments);
  return checkedRouteKey === routeKey ? "redirect-login" : "loading";
}

// Where an explicit SIGN-OUT lands, as opposed to an unauthenticated
// arrival (decideRootAuthDestination): a user who just logged out on
// web belongs on the marketing home, not back on a login form.
export function getPostSignOutDestination(
  platform: string,
): Exclude<RootAuthDestination, { type: "loading" }> {
  if (platform === "web") return { type: "external", href: APEX_WEB_HOME_URL };
  return { type: "internal", href: ROOT_LOGIN_ROUTE };
}

export function decideRootAuthDestination({
  accessToken,
  platform,
}: {
  accessToken: string | null | undefined;
  platform: string;
}): RootAuthDestination {
  if (accessToken === undefined) return { type: "loading" };
  if (accessToken) return { type: "internal", href: POST_LOGIN_ROUTE };
  if (platform === "web") {
    return { type: "external", href: APEX_LOGIN_URL };
  }
  return { type: "internal", href: ROOT_LOGIN_ROUTE };
}
