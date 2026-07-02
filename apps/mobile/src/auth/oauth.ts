import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { CLOUD_URL } from "../lib/env";
import { applySession } from "./session";

// Custom-scheme deep link the cloud's OAuth callback redirects to.
// Matches "scheme": "liaoran" in app.json.
const NATIVE_REDIRECT = "liaoran://auth/callback";
const WEB_CALLBACK_PATH = "/auth/callback";
const WEB_CALLBACK_STORAGE_KEY = "liaoran.oauth.callback";
const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";
const NATIVE_WEB_HANDOFF_CALLBACK = `${MOBILE_WEB_ORIGIN}${WEB_CALLBACK_PATH}?native=1`;

export interface CallbackData {
  token: string;
  userId: string | null;
}

function getWebStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeRoute(parsed: URL): string {
  return [parsed.hostname, parsed.pathname.replace(/^\/+/, "")]
    .filter(Boolean)
    .join("/");
}

function isOAuthCallback(parsed: URL): boolean {
  if (parsed.protocol === "liaoran:") {
    return normalizeRoute(parsed) === "auth/callback";
  }
  return parsed.pathname === WEB_CALLBACK_PATH;
}

export function getOAuthSignOutUrl(
  platform: string = Platform.OS,
): string | null {
  if (platform === "web") return null;
  return `${CLOUD_URL}/oauth/sign-out?callbackURL=${encodeURIComponent(
    NATIVE_REDIRECT,
  )}`;
}

export function parseCallback(url: string): CallbackData | null {
  try {
    const parsed = new URL(url);
    if (!isOAuthCallback(parsed)) return null;
    const token = parsed.searchParams.get("token");
    if (!token) return null;
    return { token, userId: parsed.searchParams.get("userId") };
  } catch {
    return null;
  }
}

export function rememberOAuthCallback(url: string): CallbackData | null {
  const data = parseCallback(url);
  if (!data) return null;
  getWebStorage()?.setItem(WEB_CALLBACK_STORAGE_KEY, JSON.stringify(data));
  return data;
}

export function consumeRememberedOAuthCallback(): CallbackData | null {
  const storage = getWebStorage();
  const raw = storage?.getItem(WEB_CALLBACK_STORAGE_KEY);
  if (!raw) return null;
  storage?.removeItem(WEB_CALLBACK_STORAGE_KEY);
  try {
    const parsed = JSON.parse(raw) as Partial<CallbackData>;
    if (typeof parsed.token !== "string" || !parsed.token) return null;
    return {
      token: parsed.token,
      userId: typeof parsed.userId === "string" ? parsed.userId : null,
    };
  } catch {
    return null;
  }
}

export async function fetchCookieAccessToken(): Promise<string | null> {
  if (typeof fetch !== "function") return null;
  const response = await fetch(`${CLOUD_URL}/api/auth/access-token`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) return null;
  const parsed = (await response.json().catch(() => null)) as {
    token?: unknown;
  } | null;
  return typeof parsed?.token === "string" && parsed.token
    ? parsed.token
    : null;
}

// Native launches the cloud's 302 launcher in a custom tab because RN fetch
// and the in-app browser do not share a cookie jar. Production web never
// starts OAuth here — m.liaoran.com/login redirects to liaoran.com/login.
export async function startOAuthFlow(
  provider: string,
): Promise<CallbackData | null> {
  const launcher =
    `${CLOUD_URL}/oauth/start/${provider}` +
    `?callbackURL=${encodeURIComponent(NATIVE_WEB_HANDOFF_CALLBACK)}`;
  const result = await WebBrowser.openAuthSessionAsync(
    launcher,
    NATIVE_REDIRECT,
  );
  const direct =
    result.type === "success" && result.url ? parseCallback(result.url) : null;
  const data = direct ?? consumeRememberedOAuthCallback();
  if (!data) return null;
  await applySession(data.token);
  return data;
}

export async function signOutBrowserSession(): Promise<void> {
  const signOutUrl = getOAuthSignOutUrl();
  if (!signOutUrl) return;
  await WebBrowser.openAuthSessionAsync(signOutUrl, NATIVE_REDIRECT).catch(
    () => undefined,
  );
}
