import { landingLocale } from "@liaoran/shared/locales/landing";

const MOBILE_WEB_BREAKPOINT = 1024;
export const APEX_WEB_ORIGIN = "https://liaoran.com";
export const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";

const EXCLUDED_ROUTES = [
  "/agents",
  "/api",
  "/artifacts",
  "/auth/callback",
  "/download",
  "/health",
  "/login",
  "/legal",
  "/oauth",
  "/s",
  "/signin",
];
const STATIC_ASSET_PATH = /\.[a-z0-9]{2,8}$/i;

export function isMobileViewport(viewportWidth: number): boolean {
  return (
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0 &&
    viewportWidth < MOBILE_WEB_BREAKPOINT
  );
}

export function getMobileWebRedirectUrl(
  href: string,
  viewportWidth: number,
): string | null {
  if (!isMobileViewport(viewportWidth)) return null;

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.origin !== APEX_WEB_ORIGIN) return null;

  const pathname = url.pathname.replace(/\/+$/, "");
  if (!pathname || landingLocale(pathname) || STATIC_ASSET_PATH.test(pathname)) {
    return null;
  }
  if (
    EXCLUDED_ROUTES.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`),
    )
  )
    return null;

  return `${MOBILE_WEB_ORIGIN}${url.pathname}${url.search}${url.hash}`;
}
