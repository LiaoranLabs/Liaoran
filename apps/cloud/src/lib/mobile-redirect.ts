const APEX_HOST = "liaoran.com";
const MOBILE_ORIGIN = "https://m.liaoran.com";
const MOBILE_USER_AGENT =
  /Android.*Mobile|BlackBerry|iPhone|iPod|IEMobile|Mobile|Opera Mini|Windows Phone/i;

// Each entry excludes the route itself, a trailing-slash variant, and
// everything nested under it. "/" (sign-out landing) and the login/auth
// routes stay on the apex on purpose; the rest are server routes the SPA
// redirect must not hijack.
const EXCLUDED_ROUTES = [
  "/agents",
  "/api",
  "/artifacts",
  "/auth/callback",
  "/health",
  "/login",
  "/oauth",
  "/signin",
];
const STATIC_ASSET_PATH = /\.[a-z0-9]{2,8}$/i;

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
  const normalized = pathname.replace(/\/+$/, "");
  if (!normalized) return true; // "/"
  if (STATIC_ASSET_PATH.test(normalized)) return true;
  return EXCLUDED_ROUTES.some(
    (route) => normalized === route || normalized.startsWith(`${route}/`),
  );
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

  return new URL(url.pathname + url.search, MOBILE_ORIGIN).toString();
}
