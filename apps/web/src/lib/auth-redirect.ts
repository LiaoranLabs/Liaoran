export type AuthRedirectState = {
  redirectTo?: string;
};

export function getRequestedPath(pathname: string, search = "", hash = "") {
  return `${pathname}${search}${hash}`;
}

export function getPostAuthDestination(state: unknown) {
  if (!state || typeof state !== "object") {
    return "/onboarding";
  }

  const redirectTo = (state as AuthRedirectState).redirectTo;

  if (typeof redirectTo !== "string") {
    return "/onboarding";
  }

  if (!redirectTo.startsWith("/") || redirectTo.startsWith("//")) {
    return "/onboarding";
  }

  return redirectTo;
}
