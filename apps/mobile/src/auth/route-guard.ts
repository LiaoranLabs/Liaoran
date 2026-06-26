export type AuthRouteStatus = "checking" | "signed-in" | "signed-out";
export type AuthRouteDecision = "allow" | "loading" | "redirect-login";

export function getAuthRouteKey(segments: readonly string[]): string {
  return segments.join("/");
}

export function isPublicAuthRoute(segments: readonly string[]): boolean {
  const [first, second] = segments;
  return (
    segments.length === 0 ||
    first === "(auth)" ||
    (first === "auth" && second === "callback")
  );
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
