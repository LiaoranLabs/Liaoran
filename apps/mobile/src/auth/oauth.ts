import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { CLOUD_URL } from "../lib/env";
import { applySession } from "./session";

// Custom-scheme deep link the cloud's OAuth callback redirects to.
// Matches "scheme": "liaoran" in app.json.
const NATIVE_REDIRECT = "liaoran://auth/callback";
const WEB_CALLBACK_PATH = "/auth/callback";
const WEB_CALLBACK_STORAGE_KEY = "liaoran.oauth.callback";

export interface CallbackData {
  token: string;
  userId: string | null;
}

function getCurrentWebOrigin(): string | null {
  if (typeof window === "undefined") return null;
  return typeof window.location?.origin === "string"
    ? window.location.origin
    : null;
}

function navigateSameWindow(url: string): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  window.location.assign(url);
  return true;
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

export function getOAuthRedirectUrl(
  platform: string = Platform.OS,
  webOrigin: string | null = getCurrentWebOrigin(),
): string {
  if (platform === "web" && webOrigin) {
    return `${webOrigin.replace(/\/+$/, "")}${WEB_CALLBACK_PATH}`;
  }
  return NATIVE_REDIRECT;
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

export async function fetchCallbackSession(): Promise<CallbackData | null> {
  if (typeof fetch !== "function") return null;
  const response = await fetch(`${CLOUD_URL}/api/auth/mobile-session-token`, {
    credentials: "include",
  });
  if (!response.ok) return null;
  const parsed = (await response.json()) as Partial<CallbackData>;
  if (typeof parsed.token !== "string" || !parsed.token) return null;
  return {
    token: parsed.token,
    userId: typeof parsed.userId === "string" ? parsed.userId : null,
  };
}

// Hits the cloud's mobile OAuth launcher, which POSTs to better-auth's
// /sign-in/social internally and 302s the browser to the provider's
// authorize URL. The state cookie better-auth sets during sign-in and
// the cookie the GitHub callback validates live in the same in-app
// browser session — that doesn't work if the POST happens from RN
// fetch (separate cookie jar). RNW uses a same-window navigation instead of
// WebBrowser's popup-based web auth session.
export async function startOAuthFlow(
  provider: string,
): Promise<CallbackData | null> {
  const redirect = getOAuthRedirectUrl();
  const launcher =
    `${CLOUD_URL}/oauth/start/${provider}` +
    `?callbackURL=${encodeURIComponent(redirect)}`;
  if (navigateSameWindow(launcher)) return null;
  const result = await WebBrowser.openAuthSessionAsync(launcher, redirect);
  const direct =
    result.type === "success" && result.url ? parseCallback(result.url) : null;
  const data = direct ?? consumeRememberedOAuthCallback();
  if (!data) return null;
  await applySession(data.token);
  return data;
}
