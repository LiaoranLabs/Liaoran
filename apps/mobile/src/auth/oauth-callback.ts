import * as WebBrowser from "expo-web-browser";
import {
  consumeRememberedOAuthCallback,
  fetchCookieAccessToken,
  NATIVE_REDIRECT,
  parseCallback,
  rememberOAuthCallback,
} from "./oauth";
import { applyAccessToken, applySession } from "./session";

type CompleteOAuthCallbackOptions = {
  href?: string;
  onComplete: () => void;
  onError: (message: string) => void;
  shouldCompleteAuthSession?: () => boolean;
};

function currentHref(): string {
  return typeof window === "undefined" ? "" : window.location.href;
}

function isPopupAuthSessionWindow(): boolean {
  if (typeof window === "undefined") return true;
  return !!window.opener || window.parent !== window;
}

// The mid-migration browser handoff landed on m.liaoran.com/auth/callback
// with ?native=1; forward its session token to the app scheme instead of
// logging into RNW.
function buildNativeHandoffURL(href: string): string | null {
  try {
    if (new URL(href).searchParams.get("native") !== "1") return null;
  } catch {
    return null;
  }
  const data = parseCallback(href);
  if (!data) return null;
  const target = new URL(NATIVE_REDIRECT);
  target.searchParams.set("token", data.token);
  if (data.userId) target.searchParams.set("userId", data.userId);
  return target.toString();
}

function redirectNativeHandoff(url: string): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.location.replace === "function") {
    window.location.replace(url);
  } else {
    window.location.href = url;
  }
  return true;
}

export async function completeOAuthCallback({
  href = currentHref(),
  onComplete,
  onError,
  shouldCompleteAuthSession = isPopupAuthSessionWindow,
}: CompleteOAuthCallbackOptions): Promise<void> {
  try {
    const nativeHandoffURL = buildNativeHandoffURL(href);
    if (nativeHandoffURL && redirectNativeHandoff(nativeHandoffURL)) return;

    const data = rememberOAuthCallback(href);
    const callbackData = consumeRememberedOAuthCallback() ?? data;
    if (callbackData) {
      await applySession(callbackData.token);
      onComplete();
      return;
    }

    if (shouldCompleteAuthSession()) {
      const completion = WebBrowser.maybeCompleteAuthSession();
      if (completion.type === "success") return;
    }

    const accessToken = await fetchCookieAccessToken();
    if (!accessToken) {
      onError("OAuth callback is missing a session token.");
      return;
    }
    await applyAccessToken(accessToken);
    onComplete();
  } catch (e) {
    onError((e as Error).message);
  }
}
