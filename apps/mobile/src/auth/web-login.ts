// Production mobile web has no login UI of its own: m.liaoran.com/login
// hands the browser to the apex login page, and the session comes back via
// the trusted https://m.liaoran.com/auth/callback?token=… redirect.
const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";
export const APEX_LOGIN_URL = "https://liaoran.com/login";

export function getWebLoginRedirectUrl(
  origin: string | null | undefined,
): string | null {
  return origin === MOBILE_WEB_ORIGIN ? APEX_LOGIN_URL : null;
}
