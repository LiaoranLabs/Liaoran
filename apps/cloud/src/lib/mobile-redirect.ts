const APEX_HOST = "liaoran.com";
const MOBILE_ORIGIN = "https://m.liaoran.com";

const EXCLUDED_EXACT_PATHS = new Set(["/api", "/health", "/oauth", "/signin"]);
const EXCLUDED_PREFIXES = [
  "/api/",
  "/oauth/",
  "/signin/",
  "/agents/",
  "/artifacts/",
];
const STATIC_ASSET_PATH = /\.[a-z0-9]{2,8}$/i;
const MOBILE_USER_AGENT =
  /Android.*Mobile|BlackBerry|iPhone|iPod|IEMobile|Mobile|Opera Mini|Windows Phone/i;

function isSafeNavigationMethod(method: string): boolean {
  return method === "GET" || method === "HEAD";
}

function isMobileUserAgent(userAgent: string | null): boolean {
  return !!userAgent && MOBILE_USER_AGENT.test(userAgent);
}

function isHtmlDocumentRequest(request: Request): boolean {
  const destination = request.headers.get("sec-fetch-dest");
  if (destination === "document") return true;
  const accept = request.headers.get("accept");
  return !!accept && accept.toLowerCase().includes("text/html");
}

function isRedirectExcludedPath(pathname: string): boolean {
  if (EXCLUDED_EXACT_PATHS.has(pathname)) return true;
  if (STATIC_ASSET_PATH.test(pathname)) return true;
  return EXCLUDED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function getMobileWebRedirectUrl(request: Request): string | undefined {
  if (!isSafeNavigationMethod(request.method)) return undefined;
  if (!isMobileUserAgent(request.headers.get("user-agent"))) return undefined;
  if (!isHtmlDocumentRequest(request)) return undefined;

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return undefined;
  }

  if (url.hostname !== APEX_HOST) return undefined;
  if (isRedirectExcludedPath(url.pathname)) return undefined;

  const target = new URL(url.pathname + url.search, MOBILE_ORIGIN);
  return target.toString();
}
