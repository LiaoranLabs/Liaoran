import { refreshAccessToken } from "../auth/access-token";
import { runApiRequest } from "../api/request-gate";
import { tokens } from "../auth/tokens";
import { isAccessTokenFresh } from "../auth/jwt";

export type WsAuthDecision =
  { type: "connect"; token: string } | { type: "retry" } | { type: "stop" };

interface WsAuthDeps {
  getAccessToken: () => Promise<string | null>;
  getSessionToken: () => Promise<string | null>;
  refreshAccessToken: () => Promise<boolean>;
  now: () => number;
}

export async function resolveWsAuthDecision(
  options: { forceRefresh?: boolean; deps?: Partial<WsAuthDeps> } = {},
): Promise<WsAuthDecision> {
  const deps: WsAuthDeps = {
    getAccessToken: tokens.getAccessToken,
    getSessionToken: tokens.getSessionToken,

    refreshAccessToken: () =>
      runApiRequest((signal) => refreshAccessToken(signal)),
    now: Date.now,
    ...options.deps,
  };
  const accessToken = await deps.getAccessToken();
  if (
    accessToken &&
    !options.forceRefresh &&
    isAccessTokenFresh(accessToken, deps.now)
  ) {
    return { type: "connect", token: accessToken };
  }

  const sessionToken = await deps.getSessionToken();
  if (!sessionToken) {
    return { type: "retry" };
  }

  let refreshed = false;
  try {
    refreshed = await deps.refreshAccessToken();
  } catch {
    return { type: "retry" };
  }
  if (!refreshed) {
    return { type: "stop" };
  }
  const refreshedToken = await deps.getAccessToken();
  return refreshedToken
    ? { type: "connect", token: refreshedToken }
    : { type: "stop" };
}
