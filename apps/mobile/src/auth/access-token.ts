import { CLOUD_URL } from "../lib/env";
import { getStoredLocalePreference } from "../lib/locale-preference";
import { pauseApiRequests } from "../api/request-gate";
import { cancelAuthTransitions } from "./auth-transition";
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

// A newly installed bearer must not be overwritten by a refresh that started
// under the preceding authentication lifecycle.
export function invalidateAccessTokenRefresh(): void {
  authWriteGeneration += 1;
  refreshAccessTokenPromise = null;
}

export function prepareAccessTokenInstallation(): void {
  refreshBlockedBySignOut = false;
  invalidateAccessTokenRefresh();
}

async function clearStoredAuthTokens(): Promise<void> {
  authWriteGeneration += 1;
  refreshAccessTokenPromise = null;
  await tokens.clear();
}

async function requestAccessToken(
  sessionToken?: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  if (typeof fetch !== "function") return null;
  const locale = await getStoredLocalePreference();
  const response = await fetch(`${CLOUD_URL}/api/auth/access-token`, {
    method: "POST",
    credentials: "include",
    headers: {
      ...sessionHeaders(sessionToken),
      "x-liaoran-locale": locale,
    },
    signal,
  });
  if (!response.ok) return null;
  return readAccessToken(await response.json().catch(() => null));
}

export async function requestAccessTokenForSession(
  sessionToken: string,
  signal?: AbortSignal,
): Promise<string | null> {
  return requestAccessToken(sessionToken, signal);
}

async function runRefreshAccessToken(signal?: AbortSignal): Promise<boolean> {
  if (refreshBlockedBySignOut) {
    return false;
  }
  const generation = authWriteGeneration;
  const sessionToken = await tokens.getSessionToken();
  const accessToken = await requestAccessToken(sessionToken, signal);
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

export function refreshAccessToken(signal?: AbortSignal): Promise<boolean> {
  if (!refreshAccessTokenPromise) {
    const refresh = runRefreshAccessToken(signal).finally(() => {
      if (refreshAccessTokenPromise === refresh) {
        refreshAccessTokenPromise = null;
      }
    });
    refreshAccessTokenPromise = refresh;
  }
  return refreshAccessTokenPromise;
}

export async function signOutSession(): Promise<void> {
  const requestPause = pauseApiRequests();
  // Invalidate owner lookups synchronously. Remote sign-out can take an
  // arbitrary amount of time and must not leave an older /users/me response
  // able to rebind the replica while it is in flight.
  cancelAuthTransitions();
  refreshBlockedBySignOut = true;
  try {
    await requestPause.waitForDrain();
    if (typeof fetch !== "function") {
      await clearStoredAuthTokens();
      return;
    }
    const sessionToken = await tokens.getSessionToken();
    await clearStoredAuthTokens();
    // The cookie-jar sign-out and the bearer-token revoke target different
    // session stores; run them in parallel.
    const requests = [
      requestPause
        .run((signal) =>
          fetch(`${CLOUD_URL}/api/auth/sign-out`, {
            method: "POST",
            credentials: "include",
            headers: authTransitionHeaders(),
            body: "{}",
            signal,
          }),
        )
        .catch(() => undefined),
    ];
    if (sessionToken) {
      requests.push(
        requestPause
          .run((signal) =>
            fetch(`${CLOUD_URL}/api/auth/revoke-session`, {
              method: "POST",
              credentials: "include",
              headers: {
                ...sessionHeaders(sessionToken),
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ token: sessionToken }),
              signal,
            }),
          )
          .catch(() => undefined),
      );
    }
    await Promise.all(requests);
  } finally {
    requestPause.release();
  }
}
