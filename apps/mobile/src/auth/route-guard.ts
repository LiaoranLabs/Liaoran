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

  const routeKey = getAuthRouteKey(segments);
  if (checkedRouteKey !== routeKey || status === "checking") {
    return "loading";
  }

  return status === "signed-out" ? "redirect-login" : "allow";
}
