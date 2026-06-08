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
