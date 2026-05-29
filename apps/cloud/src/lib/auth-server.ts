import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { bearer } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/control/schema";
import { isDevHttpOrigin, originOf, trustedFrontendOrigins } from "./origin";

// IS_DEV is the local-only gate that keeps `emailAndPassword` off in prod
// — without it, anyone hitting /api/auth/sign-up/email could mint an
// account, bypassing OAuth entirely. Set to "1" by .dev.vars during
// `wrangler dev`; production leaves it unset.
//
// Google credentials are declared as optional rather than `Pick`ed from
// `Env` so the file typechecks on fresh clones whose `.dev.vars` (and
// therefore the wrangler-generated `Env`) don't include the keys yet.
// Once they land in `.dev.vars` / prod secrets, `env.GOOGLE_CLIENT_ID`
// resolves to a real string at runtime.
export type AuthEnv = Pick<
  Env,
  | "liaoran_control"
  | "BETTER_AUTH_SECRET"
  | "BETTER_AUTH_URL"
  | "GITHUB_CLIENT_ID"
  | "GITHUB_CLIENT_SECRET"
  | "IS_DEV"
> & {
  BETTER_AUTH_COOKIE_DOMAIN?: string;
  BETTER_AUTH_TRUSTED_ORIGINS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};

type TrustedOriginsEnv = {
  BETTER_AUTH_URL?: string;
  BETTER_AUTH_TRUSTED_ORIGINS?: string;
  IS_DEV?: string;
};

type CookieDomainEnv = {
  BETTER_AUTH_COOKIE_DOMAIN?: string;
  BETTER_AUTH_URL?: string;
};

type CrossSubDomainCookieConfig = {
  enabled: true;
  domain: string;
};

type SessionRedirectPayload = {
  token: string | undefined;
  userId: string | undefined;
};

export function getTrustedAuthOrigins(
  request: Request | undefined,
  env: TrustedOriginsEnv,
): string[] {
  const origins = new Set<string>(["liaoran://"]);
  const configuredAuthOrigin = originOf(env.BETTER_AUTH_URL);
  if (configuredAuthOrigin) origins.add(configuredAuthOrigin);
  const configuredFrontendOrigins = trustedFrontendOrigins(
    env.BETTER_AUTH_TRUSTED_ORIGINS,
  );
  for (const origin of configuredFrontendOrigins) {
    origins.add(origin);
  }
  if (request) {
    try {
      origins.add(new URL(request.url).origin);
    } catch {
      /* ignore malformed request URLs */
    }
    const requestOrigin = request.headers.get("Origin");
    if (
      requestOrigin &&
      env.IS_DEV === "1" &&
      isDevHttpOrigin(requestOrigin)
    ) {
      origins.add(requestOrigin);
    }
  }
  return [...origins];
}

function isNativeOAuthCallback(url: URL): boolean {
  if (url.protocol !== "liaoran:") return false;
  const route = [url.hostname, url.pathname.replace(/^\/+/, "")]
    .filter(Boolean)
    .join("/");
  return route === "auth/callback";
}

function isTrustedWebOAuthCallback(
  url: URL,
  env: TrustedOriginsEnv,
): boolean {
  if (url.pathname !== "/auth/callback") return false;
  if (trustedFrontendOrigins(env.BETTER_AUTH_TRUSTED_ORIGINS).includes(url.origin)) {
    return true;
  }
  return env.IS_DEV === "1" && isDevHttpOrigin(url.origin);
}

export function appendSessionToOAuthRedirect(
  location: string,
  env: TrustedOriginsEnv,
  payload: SessionRedirectPayload,
): string | undefined {
  if (!payload.token || !payload.userId) return undefined;
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return undefined;
  }
  if (!isNativeOAuthCallback(url) && !isTrustedWebOAuthCallback(url, env)) {
    return undefined;
  }
  url.searchParams.set("token", payload.token);
  url.searchParams.set("userId", payload.userId);
  return url.toString();
}

function normalizeRootCookieDomain(value: string | undefined): string | undefined {
  const domain = value?.trim().replace(/^\.+/, "").toLowerCase();
  if (!domain || domain === "localhost" || !domain.includes(".")) {
    return undefined;
  }
  return domain;
}

function inferLiaoranCookieDomain(authUrl: string | undefined): string | undefined {
  if (!authUrl) return undefined;
  try {
    const hostname = new URL(authUrl).hostname.toLowerCase();
    if (hostname === "liaoran.com" || hostname.endsWith(".liaoran.com")) {
      return "liaoran.com";
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function getCrossSubDomainCookieConfig(
  env: CookieDomainEnv,
): CrossSubDomainCookieConfig | undefined {
  const configured = normalizeRootCookieDomain(env.BETTER_AUTH_COOKIE_DOMAIN);
  const inferred = configured ?? inferLiaoranCookieDomain(env.BETTER_AUTH_URL);
  return inferred ? { enabled: true, domain: inferred } : undefined;
}

// Wires Better-Auth against the control-plane D1 via the Drizzle
// adapter. Schema reuses the canonical user/session/account/verification
// tables we already shipped in step 1.
//
// GitHub OAuth is enabled when both client id + secret are present;
// email+password is always on for spike testing without the OAuth
// round-trip.
export function createAuth(env: AuthEnv) {
  const db = drizzle(env.liaoran_control, { schema });
  const crossSubDomainCookies = getCrossSubDomainCookieConfig(env);
  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    // Bearer lets the mobile client send the session token via the
    // Authorization header (no cookie). Cookie sessions stay unchanged.
    plugins: [bearer()],
    // Trust the configured auth URL, explicit static frontend origins, the host
    // the worker is actually being hit at, and dev-only private/loopback browser
    // origins such as RNW preview on http://192.168.x.x:4174. Better-Auth's CSRF
    // check compares the browser's Origin header against trustedOrigins;
    // production never trusts arbitrary private-network origins.
    //
    // `liaoran://` is the mobile deep-link scheme; the OAuth callback
    // redirects there after sign-in. Custom-scheme origins cannot be
    // spoofed by a browser, so trusting it unconditionally is safe.
    trustedOrigins: (request) => getTrustedAuthOrigins(request, env),
    // When the OAuth callback would redirect to a liaoran:// URL, the
    // mobile client can't read the session cookie — instead it picks up
    // the session token from the URL. Inject ?token=…&userId=… here so
    // the deep-link handler in apps/mobile can store it.
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const headers = ctx.context?.responseHeaders;
        if (!headers) return;
        const location = headers.get("Location");
        if (!location) return;
        const newSession = ctx.context?.newSession;
        const token = newSession?.session?.token;
        const userId = newSession?.user?.id;
        const nextLocation = appendSessionToOAuthRedirect(location, env, {
          token,
          userId,
        });
        if (nextLocation) headers.set("Location", nextLocation);
      }),
    },
    advanced: {
      ...(crossSubDomainCookies ? { crossSubDomainCookies } : {}),
      // Cloudflare puts the real client IP in cf-connecting-ip, not the
      // standard x-forwarded-for. Without this, rate limiting silently
      // skips every request ("could not determine client IP address").
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
      },
    },
    // Dev-only: the local sign-in screen short-circuits via
    // signIn.email({ email: "<slug>@local.liaoran.com", password: "..." }).
    // In prod we lock this off so OAuth is the only sign-up path.
    emailAndPassword: { enabled: env.IS_DEV === "1" },
    socialProviders: {
      ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
        ? {
            github: {
              clientId: env.GITHUB_CLIENT_ID,
              clientSecret: env.GITHUB_CLIENT_SECRET,
            },
          }
        : {}),
      ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            },
          }
        : {}),
    },
  });
}

export type AuthedUser = { id: string; email: string; name: string };
