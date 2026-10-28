export const ACCESS_TOKEN_REFRESH_MARGIN_MS = 30_000;

export function accessTokenRefreshDelay(
  expiresAtMs: number | null | undefined,
  now = Date.now(),
): number {
  return Math.max(0, (expiresAtMs ?? 0) - now - ACCESS_TOKEN_REFRESH_MARGIN_MS);
}
