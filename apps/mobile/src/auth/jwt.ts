import { ACCESS_TOKEN_REFRESH_MARGIN_MS } from "@liaoran/shared/util/access-token-refresh";

export function decodeJwtObject(
  segment: string,
): Record<string, unknown> | null {
  if (typeof globalThis.atob !== "function") return null;
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const bytes = globalThis.atob(padded);
    const json = decodeURIComponent(
      Array.from(
        bytes,
        (byte) => `%${byte.charCodeAt(0).toString(16).padStart(2, "0")}`,
      ).join(""),
    );
    const value = JSON.parse(json) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function accessTokenExpiresAt(token: string | null): number | null {
  const payload = token?.split(".")[1];
  const exp = payload ? decodeJwtObject(payload)?.exp : null;
  return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
}

export function isAccessTokenFresh(
  token: string,
  now = Date.now,
  skewSeconds = ACCESS_TOKEN_REFRESH_MARGIN_MS / 1000,
): boolean {
  const expiresAt = accessTokenExpiresAt(token);
  return expiresAt !== null && now() < expiresAt - skewSeconds * 1000;
}
