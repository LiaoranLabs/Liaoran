import Constants from "expo-constants";

const FALLBACK_APP_VERSION = "0.0.0";

export function formatAppVersion(version: string | null | undefined): string {
  const normalized = version?.trim();
  return `v${normalized || FALLBACK_APP_VERSION}`;
}

export const APP_VERSION = formatAppVersion(
  Constants.nativeAppVersion ?? Constants.expoConfig?.version,
);
