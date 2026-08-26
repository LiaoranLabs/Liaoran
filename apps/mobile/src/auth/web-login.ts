


const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";
export const APEX_LOGIN_URL = "https://liaoran.com/login";

export function getWebLoginRedirectUrl(
  origin: string | null | undefined,
): string | null {
  return origin === MOBILE_WEB_ORIGIN ? APEX_LOGIN_URL : null;
}
