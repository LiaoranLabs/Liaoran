import { Platform } from "react-native";
import { fetchCookieAccessToken } from "./oauth";
import { applyAccessToken } from "./session";
import { tokens } from "./tokens";

export async function resolveInitialAccessToken(
  platform: string = Platform.OS,
): Promise<string | null> {
  const accessToken = await tokens.getAccessToken();
  if (accessToken) {
    await applyAccessToken(accessToken);
    return accessToken;
  }
  if (platform !== "web") return null;

  const cookieAccessToken = await fetchCookieAccessToken();
  if (!cookieAccessToken) return null;
  await applyAccessToken(cookieAccessToken);
  return cookieAccessToken;
}
