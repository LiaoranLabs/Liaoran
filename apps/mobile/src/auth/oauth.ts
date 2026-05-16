import * as WebBrowser from "expo-web-browser";
import { applySession } from "../api/client";
import { CLOUD_URL } from "../lib/env";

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

export async function startOAuthFlow(
  provider: string,
): Promise<CallbackData | null> {
  const authUrl =
    `${CLOUD_URL}/api/auth/sign-in/social/${provider}` +
    `?callbackURL=${encodeURIComponent(REDIRECT)}`;
  const result = await WebBrowser.openAuthSessionAsync(authUrl, REDIRECT);
  if (result.type !== "success" || !result.url) return null;
  const data = parseCallback(result.url);
  if (!data) return null;
  await applySession(data.token);
  return data;
}
