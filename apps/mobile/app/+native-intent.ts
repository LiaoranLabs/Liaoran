interface RedirectSystemPathOptions {
  path: string;
  initial: boolean;
}

const APP_PROTOCOL = "liaoran:";
const DEV_CLIENT_ROUTE = "expo-development-client";
const OAUTH_CALLBACK_ROUTE = "auth/callback";

export function redirectSystemPath({
  path,
  initial,
}: RedirectSystemPathOptions): string | null {
  try {
    return normalizeLiaoranSystemPath(path, initial);
  } catch {
    return "/";
  }
}

function normalizeLiaoranSystemPath(
  rawPath: string,
  initial: boolean,
): string | null {
  let url: URL;
  try {
    url = new URL(rawPath);
  } catch {
    return rawPath;
  }

  if (url.protocol !== APP_PROTOCOL) return rawPath;

  const route = [url.hostname, url.pathname.replace(/^\/+/, "")]
    .filter(Boolean)
    .join("/");

  if (!route) return "/";
  if (route === DEV_CLIENT_ROUTE) return "/";
  if (route === OAUTH_CALLBACK_ROUTE) return initial ? "/" : null;
  if (route === "apps/callback") return initial ? "/settings/apps" : null;

  return `/${route}${url.search}${url.hash}`;
}
