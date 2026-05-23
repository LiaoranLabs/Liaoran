interface RedirectSystemPathOptions {
  path: string;
  initial: boolean;
}

const APP_PROTOCOL = "liaoran:";
const OAUTH_CALLBACK_ROUTE = "auth/callback";

export function redirectSystemPath({
  path,
}: RedirectSystemPathOptions): string {
  try {
    return normalizeLiaoranSystemPath(path) ?? path;
  } catch {
    return "/";
  }
}

function normalizeLiaoranSystemPath(rawPath: string): string | null {
  let url: URL;
  try {
    url = new URL(rawPath);
  } catch {
    return null;
  }

  if (url.protocol !== APP_PROTOCOL) return null;

  const route = [url.hostname, url.pathname.replace(/^\/+/, "")]
    .filter(Boolean)
    .join("/");

  if (!route) return "/";
  if (route === OAUTH_CALLBACK_ROUTE) return "/";

  return `/${route}${url.search}${url.hash}`;
}
