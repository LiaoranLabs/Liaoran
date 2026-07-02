const FALLBACK_APP_VERSION = "0.0.0";
const FALLBACK_CLOUD_HOST = "local";

export function formatAppVersion(version: string | null | undefined): string {
  const normalized = version?.trim();
  return `v${normalized || FALLBACK_APP_VERSION}`;
}

export function formatCloudHost(origin: string | null | undefined): string {
  const normalized = origin?.trim();
  if (!normalized) return FALLBACK_CLOUD_HOST;

  try {
    return new URL(normalized).host;
  } catch {
    return (
      normalized
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, "")
        .trim() || FALLBACK_CLOUD_HOST
    );
  }
}

export const APP_VERSION = formatAppVersion(
  typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : undefined,
);

export const CLOUD_DISPLAY_NAME = formatCloudHost(
  typeof window !== "undefined" ? window.location.origin : undefined,
);
