const DEFAULT_TRUSTED_FRONTEND_ORIGINS = ["https://m.liaoran.com"];

export function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.trim()).origin;
  } catch {
    return undefined;
  }
}

export function originsOfCsv(value: string | undefined): string[] {
  const origins = new Set<string>();
  for (const candidate of value?.split(",") ?? []) {
    const origin = originOf(candidate);
    if (origin) origins.add(origin);
  }
  return [...origins];
}

export function trustedFrontendOrigins(value: string | undefined): string[] {
  return [
    ...new Set([...DEFAULT_TRUSTED_FRONTEND_ORIGINS, ...originsOfCsv(value)]),
  ];
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname.startsWith("10.") ||
    hostname.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
  );
}

export function isDevHttpOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      isPrivateOrLoopbackHost(url.hostname)
    );
  } catch {
    return false;
  }
}
