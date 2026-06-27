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

let refreshAccessTokenPromise: Promise<boolean> | null = null;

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
  await tokens.setSessionToken(sessionToken);
  const accessToken = await requestAccessToken(sessionToken);
  if (!accessToken) {
    await tokens.clear();
    throw new Error("Could not start your session.");
  }
  return accessToken;
}

async function runRefreshAccessToken(): Promise<boolean> {
  const sessionToken = await tokens.getSessionToken();
  const accessToken = await requestAccessToken(sessionToken);
  if (!accessToken) {
    await tokens.clear();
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
  if (typeof fetch !== "function") return;
  const sessionToken = await tokens.getSessionToken();
  await fetch(`${CLOUD_URL}/api/auth/sign-out`, {
    method: "POST",
    credentials: "include",
    headers: sessionHeaders(sessionToken),
  });
}
