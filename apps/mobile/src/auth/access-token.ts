import { CLOUD_URL } from "../lib/env";
import { tokens } from "./tokens";

type AccessTokenResponse = {
  token?: unknown;
  expiresAt?: unknown;
};

function readAccessToken(value: unknown): string | null {
  const parsed = value as AccessTokenResponse | null | undefined;
  return typeof parsed?.token === "string" && parsed.token
    ? parsed.token
    : null;
}

function sessionHeaders(
  sessionToken: string | null | undefined,
): Record<string, string> | undefined {
  if (!sessionToken) return undefined;
  return { Authorization: `Bearer ${sessionToken}`, Origin: "liaoran://" };
}

function authTransitionHeaders(): Record<string, string> {
  return { "Content-Type": "application/json", Origin: "liaoran://" };
}

let refreshAccessTokenPromise: Promise<boolean> | null = null;
let authWriteGeneration = 0;
let refreshBlockedBySignOut = false;

async function clearStoredAuthTokens(): Promise<void> {
  authWriteGeneration += 1;
  refreshAccessTokenPromise = null;
  await tokens.clear();
}

async function requestAccessToken(
  sessionToken?: string | null,
): Promise<string | null> {
  if (typeof fetch !== "function") return null;
  const response = await fetch(`${CLOUD_URL}/api/auth/access-token`, {
    method: "POST",
    credentials: "include",
    headers: sessionHeaders(sessionToken),
  });
  if (!response.ok) return null;
  return readAccessToken(await response.json().catch(() => null));
}

export async function exchangeSessionForAccessToken(
  sessionToken: string,
): Promise<string> {
  refreshBlockedBySignOut = false;
  await tokens.setSessionToken(sessionToken);
  const accessToken = await requestAccessToken(sessionToken);
  if (!accessToken) {
    await clearStoredAuthTokens();
    throw new Error("Could not start your session.");
  }
  return accessToken;
}

async function runRefreshAccessToken(): Promise<boolean> {
  if (refreshBlockedBySignOut) {
    return false;
  }
  const generation = authWriteGeneration;
  const sessionToken = await tokens.getSessionToken();
  const accessToken = await requestAccessToken(sessionToken);
  if (generation !== authWriteGeneration) {
    return false;
  }
  if (!accessToken) {
    await clearStoredAuthTokens();
    return false;
  }
  await tokens.setAccessToken(accessToken);
  return true;
}

export function refreshAccessToken(): Promise<boolean> {
  refreshAccessTokenPromise ??= runRefreshAccessToken().finally(() => {
    refreshAccessTokenPromise = null;
  });
  return refreshAccessTokenPromise;
}

export async function signOutSession(): Promise<void> {
  refreshBlockedBySignOut = true;
  if (typeof fetch !== "function") {
    await clearStoredAuthTokens();
    return;
  }
  const sessionToken = await tokens.getSessionToken();
  await clearStoredAuthTokens();
  // The cookie-jar sign-out and the bearer-token revoke target different
  // session stores; run them in parallel.
  const requests = [
    fetch(`${CLOUD_URL}/api/auth/sign-out`, {
      method: "POST",
      credentials: "include",
      headers: authTransitionHeaders(),
      body: "{}",
    }).catch(() => undefined),
  ];
  if (sessionToken) {
    requests.push(
      fetch(`${CLOUD_URL}/api/auth/revoke-session`, {
        method: "POST",
        credentials: "include",
        headers: {
          ...sessionHeaders(sessionToken),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: sessionToken }),
      }).catch(() => undefined),
    );
  }
  await Promise.all(requests);
}
