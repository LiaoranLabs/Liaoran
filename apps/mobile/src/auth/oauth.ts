import * as WebBrowser from "expo-web-browser";
import { normalizeAuthFailure } from "@liaoran/shared";
import { CLOUD_URL } from "../lib/env";
import { getStoredLocalePreference } from "../lib/locale-preference";
import { applySession } from "./session";

// Custom-scheme deep link the cloud's OAuth callback redirects to.
// Matches "scheme": "liaoran" in app.json.
export const NATIVE_REDIRECT = "liaoran://auth/callback";
const WEB_CALLBACK_PATH = "/auth/callback";
const WEB_CALLBACK_STORAGE_KEY = "liaoran.oauth.callback";

export interface CallbackSuccessData {
  kind: "success";
  token: string;
  userId: string | null;
}

export interface CallbackErrorData {
  kind: "error";
  code: string;
  provider: string | null;
}

export type CallbackData = CallbackSuccessData | CallbackErrorData;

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

export function parseCallback(url: string): CallbackData | null {
  try {
    const parsed = new URL(url);
    if (!isOAuthCallback(parsed)) return null;
    const token = parsed.searchParams.get("token");
    if (token) {
      return {
        kind: "success",
        token,
        userId: parsed.searchParams.get("userId"),
      };
    }
    const code = parsed.searchParams.get("error");
    if (!code) return null;
    return {
      kind: "error",
      code,
      provider: parsed.searchParams.get("provider"),
    };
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
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.kind === "error") {
      if (typeof parsed.code !== "string" || !parsed.code) return null;
      return {
        kind: "error",
        code: parsed.code,
        provider:
          typeof parsed.provider === "string" ? parsed.provider : null,
      };
    }
    // Keep accepting callbacks stored by versions that predate the explicit
    // success/error discriminator so an in-flight OAuth popup can still
    // complete after an app update.
    if (typeof parsed.token !== "string" || !parsed.token) return null;
    return {
      kind: "success",
      token: parsed.token,
      userId: typeof parsed.userId === "string" ? parsed.userId : null,
    };
  } catch {
    return null;
  }
}

export function buildOAuthLauncherURL(
  provider: string,
  callbackURL = NATIVE_REDIRECT,
): string {
  const loginUrl = new URL(
    `/oauth/start/${encodeURIComponent(provider)}`,
    CLOUD_URL,
  );
  loginUrl.searchParams.set("callbackURL", callbackURL);

  const errorCallbackURL = new URL(callbackURL);
  errorCallbackURL.searchParams.set("provider", provider);
  loginUrl.searchParams.set("errorCallbackURL", errorCallbackURL.toString());
  return loginUrl.toString();
}

export async function fetchCookieAccessToken(): Promise<string | null> {
  if (typeof fetch !== "function") return null;
  const locale = await getStoredLocalePreference();
  const response = await fetch(`${CLOUD_URL}/api/auth/access-token`, {
    method: "POST",
    credentials: "include",
    headers: { "x-liaoran-locale": locale },
  });
  if (!response.ok) return null;
  const parsed = (await response.json().catch(() => null)) as {
    token?: unknown;
  } | null;
  return typeof parsed?.token === "string" && parsed.token
    ? parsed.token
    : null;
}

// Native OAuth starts the selected provider directly. The cloud launcher
// performs Better Auth's sign-in init on the auth origin, then redirects to
// the provider while preserving the state cookie in the in-app browser.
export async function startWebLoginFlow(
  provider: string,
): Promise<CallbackData | null> {
  const result = await WebBrowser.openAuthSessionAsync(
    buildOAuthLauncherURL(provider),
    NATIVE_REDIRECT,
  );
  const direct =
    result.type === "success" && result.url ? parseCallback(result.url) : null;
  const data = direct ?? consumeRememberedOAuthCallback();
  if (!data) return null;
  if (data.kind === "error") {
    return normalizeAuthFailure(data.code, data.provider ?? provider)
      ? data
      : null;
  }
  await applySession(data.token);
  return data;
}
