import * as WebBrowser from "expo-web-browser";
import { CLOUD_URL } from "../lib/env";
import { applySession } from "./session";

// Custom-scheme deep link the cloud's OAuth callback redirects to.
// Matches "scheme": "liaoran" in app.json.
const REDIRECT = "liaoran://auth/callback";

export interface CallbackData {
  token: string;
  userId: string | null;
}

export function parseCallback(url: string): CallbackData | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "liaoran:") return null;
    const token = parsed.searchParams.get("token");
    if (!token) return null;
    return { token, userId: parsed.searchParams.get("userId") };
  } catch {
    return null;
  }
}

// Hits the cloud's mobile OAuth launcher, which POSTs to better-auth's
// /sign-in/social internally and 302s the browser to the provider's
// authorize URL. The state cookie better-auth sets during sign-in and
// the cookie the GitHub callback validates live in the same in-app
// browser session — that doesn't work if the POST happens from RN
// fetch (separate cookie jar).
export async function startOAuthFlow(
  provider: string,
): Promise<CallbackData | null> {
  const launcher =
    `${CLOUD_URL}/oauth/start/${provider}` +
    `?callbackURL=${encodeURIComponent(REDIRECT)}`;
  const result = await WebBrowser.openAuthSessionAsync(launcher, REDIRECT);
  if (result.type !== "success" || !result.url) return null;
  const data = parseCallback(result.url);
  if (!data) return null;
  await applySession(data.token);
  return data;
}
