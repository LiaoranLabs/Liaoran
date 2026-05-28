import { cors } from "hono/cors";

type CorsEnv = {
  BETTER_AUTH_URL?: string;
  IS_DEV?: string;
};

function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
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

function isDevHttpOrigin(origin: string): boolean {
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

export function getAllowedCorsOrigin(
  origin: string,
  requestUrl: string,
  env: CorsEnv,
): string | undefined {
  if (!origin) return undefined;
  if (origin === "liaoran://") return origin;
  if (origin === originOf(requestUrl)) return origin;
  if (origin === originOf(env.BETTER_AUTH_URL)) return origin;
  if (env.IS_DEV === "1" && isDevHttpOrigin(origin)) return origin;
  return undefined;
}

export const corsMiddleware = cors({
  origin: (origin, c) =>
    getAllowedCorsOrigin(origin, c.req.url, c.env as CorsEnv),
  allowMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  credentials: true,
  maxAge: 600,
});
