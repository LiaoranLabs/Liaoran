import { APEX_LOGIN_URL } from "./web-login";

export const ROOT_LOGIN_ROUTE = "/(auth)/login";
export type RootAuthDestination =
  | { type: "loading" }
  | {
      type: "internal";
      href: typeof POST_LOGIN_ROUTE | typeof ROOT_LOGIN_ROUTE;
    }
  | { type: "external"; href: string };

export const POST_LOGIN_ROUTE = "/(tabs)/inbox";

const APEX_WEB_HOME_URL = "https://liaoran.com/";

export function getAppTab(segments: readonly string[]): string | null {
  return segments[0] === "(app)" && segments[1] === "(tabs)"
    ? (segments[2] ?? "")
    : null;
}

export function getPostSignOutDestination(
  platform: string,
): Exclude<RootAuthDestination, { type: "loading" }> {
  if (platform === "web") return { type: "external", href: APEX_WEB_HOME_URL };
  return { type: "internal", href: ROOT_LOGIN_ROUTE };
}

export function decideRootAuthDestination({
  accessToken,
  platform,
}: {
  accessToken: string | null | undefined;
  platform: string;
}): RootAuthDestination {
  if (accessToken === undefined) return { type: "loading" };
  if (accessToken) return { type: "internal", href: POST_LOGIN_ROUTE };
  if (platform === "web") {
    return { type: "external", href: APEX_LOGIN_URL };
  }
  return { type: "internal", href: ROOT_LOGIN_ROUTE };
}
