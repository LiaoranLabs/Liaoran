import { APEX_LOGIN_URL } from "./web-login";

export type AuthRouteStatus = "checking" | "signed-in" | "signed-out";
export type AuthRouteDecision = "allow" | "loading" | "redirect-login";
const ROOT_LOGIN_ROUTE = "/(auth)/login";
export type RootAuthDestination =
  | { type: "loading" }
  | {
      type: "internal";
      href: typeof POST_LOGIN_ROUTE | typeof ROOT_LOGIN_ROUTE;
    }
  | { type: "external"; href: string };

export const POST_LOGIN_ROUTE = "/(tabs)/inbox";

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

  if (status === "signed-in") return "allow";

  const routeKey = getAuthRouteKey(segments);
  return checkedRouteKey === routeKey ? "redirect-login" : "loading";
}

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
