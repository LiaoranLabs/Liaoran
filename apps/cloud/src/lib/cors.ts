import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { SPACE_HEADER } from "@liaoran/shared/organizations";
import { TIMEZONE_HEADER } from "@liaoran/shared/util/timezone";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { originOf, trustedFrontendOrigins } from "./origin";

type CorsEnv = {
  BETTER_AUTH_URL?: string;
  BETTER_AUTH_TRUSTED_ORIGINS?: string;
  IS_DEV?: string;
};

export function getAllowedCorsOrigin(
  origin: string,
  requestUrl: string,
  env: CorsEnv,
): string | undefined {
  if (!origin) return undefined;
  if (env.IS_DEV === "1") return origin;
  if (origin === "liaoran://") return origin;
  if (origin === originOf(requestUrl)) return origin;
  if (origin === originOf(env.BETTER_AUTH_URL)) return origin;
  if (
    trustedFrontendOrigins(env.BETTER_AUTH_TRUSTED_ORIGINS).includes(origin)
  ) {
    return origin;
  }
  return undefined;
}

export const corsMiddleware = cors({
  origin: (origin, c) =>
    getAllowedCorsOrigin(origin, c.req.url, c.env as CorsEnv),
  allowMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowHeaders: [
    "Accept",
    "Accept-Language",
    "Authorization",
    "Content-Type",
    SPACE_HEADER,
    LOCALE_HEADER,
    TIMEZONE_HEADER,
    "Range",
    "If-Range",
    "If-None-Match",
    "If-Modified-Since",
  ],
  credentials: true,
  maxAge: 600,
});

export const trustedOriginMiddleware = createMiddleware(async (c, next) => {
  const origin = c.req.header("origin");
  if (
    c.req.method !== "GET" &&
    origin &&
    !getAllowedCorsOrigin(origin, c.req.url, c.env as CorsEnv)
  )
    return c.json({ error: "Untrusted origin" }, 403);
  await next();
});
