import { deviceTimezone, TIMEZONE_HEADER } from "@liaoran/shared/util/timezone";
import { throwIfAborted } from "@liaoran/shared/util/abort";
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
const sessionInvalidationListeners = new Set<() => void>();

export function subscribeSessionInvalidation(listener: () => void): () => void {
  sessionInvalidationListeners.add(listener);
  return () => {
    sessionInvalidationListeners.delete(listener);
  };
}

export function invalidateAccessTokenRefresh(): void {
  authWriteGeneration += 1;
  refreshAccessTokenPromise = null;
}

export function prepareAccessTokenInstallation(): void {
  refreshBlockedBySignOut = false;
  invalidateAccessTokenRefresh();
}

async function clearStoredAuthTokens(): Promise<boolean> {
  const generation = ++authWriteGeneration;
  refreshAccessTokenPromise = null;
  await tokens.clear();
  return generation === authWriteGeneration;
}

async function requestAccessToken(
  sessionToken?: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  throwIfAborted(signal);
  if (typeof fetch !== "function")
    throw new Error("Token refresh is unavailable");
  const locale = await getStoredLocalePreference();
  const response = await fetch(`${CLOUD_URL}/api/auth/access-token`, {
    method: "POST",
    credentials: "include",
    headers: {
      ...sessionHeaders(sessionToken),
      "x-liaoran-locale": locale,
      [TIMEZONE_HEADER]: deviceTimezone(),
    },
    signal,
  });
  throwIfAborted(signal);
  if (response.status === 401) return null;
  if (!response.ok) {
    throw new Error(`Access token request failed: ${response.status}`);
  }
  const accessToken = readAccessToken(await response.json().catch(() => null));
  throwIfAborted(signal);
  if (!accessToken) throw new Error("Invalid access token response");
  return accessToken;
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
    if (await clearStoredAuthTokens()) {
      for (const listener of sessionInvalidationListeners) listener();
    }
    return false;
  }
  await tokens.setAccessToken(accessToken);
  return generation === authWriteGeneration;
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

export async function waitForCurrentAccessTokenRefresh(): Promise<void> {
  await refreshAccessTokenPromise?.catch(() => false);
}

export async function signOutSession(): Promise<void> {
  const requestPause = pauseApiRequests();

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
