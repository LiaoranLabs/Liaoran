import { refreshAccessToken } from "../auth/access-token";
import { runApiRequest } from "../api/request-gate";
import { tokens } from "../auth/tokens";

export type WsAuthDecision =
  | { type: "connect"; token: string }
  | { type: "retry" }
  | { type: "stop" };

interface WsAuthDeps {
  getAccessToken: () => Promise<string | null>;
  getSessionToken: () => Promise<string | null>;
  refreshAccessToken: () => Promise<boolean>;
  now: () => number;
}

const ACCESS_TOKEN_REFRESH_SKEW_SECONDS = 30;

function decodeBase64Url(value: string): string {
  const atobFn = (globalThis as { atob?: (input: string) => string }).atob;
  if (!atobFn) throw new Error("base64 decoder unavailable");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  return atobFn(padded);
}

export function isAccessTokenFresh(
  token: string,
  now = Date.now,
  skewSeconds = ACCESS_TOKEN_REFRESH_SKEW_SECONDS,
): boolean {
  try {
    const [, payload] = token.split(".");
    if (!payload) return false;
    const claims = JSON.parse(decodeBase64Url(payload)) as { exp?: unknown };
    if (typeof claims.exp !== "number") return false;
    return now() / 1000 < claims.exp - skewSeconds;
  } catch {
    return false;
  }
}

export async function resolveWsAuthDecision(
  options: { forceRefresh?: boolean; deps?: Partial<WsAuthDeps> } = {},
): Promise<WsAuthDecision> {
  const deps: WsAuthDeps = {
    getAccessToken: tokens.getAccessToken,
    getSessionToken: tokens.getSessionToken,
    // WebSocket authentication does not use the shared HTTP client, so its
    // refresh must explicitly join the same request gate. Account transitions
    // can then abort/drain an in-flight refresh before installing another
    // owner's session, and a refresh cannot start while requests are paused.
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
