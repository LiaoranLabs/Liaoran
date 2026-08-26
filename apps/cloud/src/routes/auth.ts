/**
 * Auth surface. Better-Auth owns the full /api/auth/* tree (signup,
 * signin, signout, session, OAuth callback). The /signin/:provider
 * launcher is a tiny browser-side helper for spike testing — apps/web
 * uses better-auth's client SDK in production.
 */
import { Hono } from "hono";
import { splitSetCookieHeader } from "better-auth/cookies";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createAccessTokenCookie,
  createClearAccessTokenCookie,
  signAccessToken,
} from "../lib/access-token";
import {
  appendSessionToOAuthRedirect,
  createAuth,
  DEV_VERIFICATION_OTP,
  emailUsesDevOtp,
  isEmailAuthEnabled,
  isNativeOAuthCallback,
  isSocialAuthProviderConfigured,
  MOBILE_WEB_ORIGIN,
  SOCIAL_AUTH_PROVIDERS,
  type AuthEnv,
  type SocialAuthProvider,
} from "../lib/auth-server";
import { parseAdminEmailAllowlist } from "../lib/backoffice/admin";
import { getUserDataManager } from "../lib/user-data-manager";
import { getUserDb } from "../lib/user-db";
import {
  getPreferredLocale,
  type Locale,
} from "@liaoran/shared/locales";
import { ensureLoginProvisioned } from "../lib/provision";
import { touchUserUpdatedAt } from "../lib/user-activity";
import type { RouteEnv } from "../lib/with-auth";
import {
  setUserLanguagePreference,
  userLanguagePreferenceFromHeaders,
} from "../services/user-language-preference";

export const authRouter = new Hono<{ Bindings: RouteEnv }>();

const ACCESS_TOKEN_CLEAR_AUTH_PREFIXES = [
  "/api/auth/sign-in",
  "/api/auth/sign-up",
  "/api/auth/sign-out",
] as const;

export function getConfiguredSocialProviders(
  env: Record<string, unknown>,
): SocialAuthProvider[] {
  return SOCIAL_AUTH_PROVIDERS.filter((provider) =>
    isSocialAuthProviderConfigured(env, provider),
  ).map((provider) => provider.id);
}

function publicString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function getAuthModes(env: Record<string, unknown>) {
  const googleClientId = publicString(env.GOOGLE_CLIENT_ID);
  // The enable/dev-OTP invariants live in auth-server.ts — the server
  // offering email OTP auth ⇔ auth-modes reporting it, and the server
  // generating the fixed dev OTP ⇔ auth-modes emitting it — so reuse
  // the same predicates instead of a parallel inline copy that can
  // drift. `emailAuth` = passwordless email-code sign-in; the dev code
  // lets the code screen pre-fill the always-known value.
  const authEnv = env as AuthEnv;
  const devVerificationCode = emailUsesDevOtp(authEnv)
    ? DEV_VERIFICATION_OTP
    : undefined;
  return {
    emailAuth: isEmailAuthEnabled(authEnv),
    socialProviders: getConfiguredSocialProviders(env),
    ...(googleClientId ? { googleClientId } : {}),
    ...(devVerificationCode ? { devVerificationCode } : {}),
  };
}

export function shouldClearAccessTokenForAuthPath(pathname: string): boolean {
  return ACCESS_TOKEN_CLEAR_AUTH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function appendSetCookies(response: Response, cookies: string[]): Response {
  const next = new Response(response.body, response);
  for (const cookie of cookies) next.headers.append("Set-Cookie", cookie);
  return next;
}

export function getSetCookieHeaders(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & {
    getSetCookie?: () => string[];
  };
  const cookies = withGetSetCookie.getSetCookie?.();
  if (cookies?.length) return cookies;
  const header = headers.get("Set-Cookie");
  return header ? splitSetCookieHeader(header) : [];
}

export function normalizeAuthHandlerRequest(request: Request): Request {
  const url = new URL(request.url);
  if (
    request.method !== "POST" ||
    url.pathname !== "/api/auth/sign-out" ||
    request.headers.has("Content-Type")
  ) {
    return request;
  }

  const headers = new Headers(request.headers);
  headers.set("Content-Type", "application/json");
  return new Request(request.url, {
    method: request.method,
    headers,
    body: "{}",
  });
}

type AccessTokenSession = {
  sessionId: string;
  sessionToken: string | null;
  user: {
    id: string;
    email: string;
    name: string;
  };
};

function readAccessTokenSession(session: unknown): AccessTokenSession | null {
  const value = session as
    | {
        session?: { id?: unknown; token?: unknown };
        user?: { id?: unknown; email?: unknown; name?: unknown };
      }
    | null
    | undefined;
  const userId = value?.user?.id;
  if (typeof userId !== "string" || !userId) return null;
  const rawToken = value?.session?.token;
  const rawId = value?.session?.id;
  const sessionToken =
    typeof rawToken === "string" && rawToken ? rawToken : null;
  return {
    sessionToken,
    sessionId:
      sessionToken ?? (typeof rawId === "string" && rawId ? rawId : userId),
    user: {
      id: userId,
      email: typeof value?.user?.email === "string" ? value.user.email : "",
      name: typeof value?.user?.name === "string" ? value.user.name : "",
    },
  };
}

async function ensureAccessTokenUserProvisioned(
  env: RouteEnv,
  session: AccessTokenSession,
  request: Request,
) {
  const onboardingLocale = getOnboardingLocale(request.headers);
  await ensureLoginProvisioned(env.liaoran_control, getUserDataManager(env), {
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    onboardingLocale,
  });
  return {
    onboardingLocale,
    selectedLocale: getSelectedAppLocale(request.headers),
  };
}

/** Only an explicit, supported app selection is authoritative enough to
 * replace an existing account preference. */
export function getSelectedAppLocale(headers: Headers): Locale | null {
  return userLanguagePreferenceFromHeaders(headers);
}

/** The explicit app selection wins over the browser/device fallback. */
export function getOnboardingLocale(headers: Headers) {
  const selected = getSelectedAppLocale(headers);
  return selected
    ? selected
    : getPreferredLocale(headers.get("accept-language"));
}

function isBackofficeAdminEmail(env: RouteEnv, email: string): boolean {
  return parseAdminEmailAllowlist(env).has(email.trim().toLowerCase());
}

export function buildOAuthFinishCallbackURL(
  requestUrl: string,
  callbackURL: string,
): string {
  const finishURL = new URL(requestUrl);
  finishURL.pathname = "/oauth/finish";
  finishURL.search = "";
  finishURL.hash = "";
  finishURL.searchParams.set("callbackURL", callbackURL);
  return finishURL.toString();
}

const MOBILE_WEB_AUTH_CALLBACK_URL = `${MOBILE_WEB_ORIGIN}/auth/callback`;
const NATIVE_OAUTH_CALLBACK_URL = "liaoran://auth/callback";

export function resolveOAuthSignOutCallbackURL(
  callbackURL: string,
): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(callbackURL);
  } catch {
    return undefined;
  }
  if (isNativeOAuthCallback(parsed)) return NATIVE_OAUTH_CALLBACK_URL;
  if (
    parsed.origin === MOBILE_WEB_ORIGIN &&
    parsed.pathname === "/auth/callback"
  ) {
    return parsed.toString();
  }
  return undefined;
}

export function resolveOAuthErrorCallbackURL(
  callbackURL: string,
  provider: string,
  requestedErrorCallbackURL?: string,
): string | undefined {
  const trustedCallbackURL = resolveOAuthSignOutCallbackURL(callbackURL);
  if (!trustedCallbackURL || !provider) return undefined;

  const errorCallbackURL = new URL(trustedCallbackURL);
  errorCallbackURL.searchParams.delete("error");
  errorCallbackURL.searchParams.delete("error_description");
  errorCallbackURL.searchParams.set("provider", provider);
  const expected = errorCallbackURL.toString();

  if (!requestedErrorCallbackURL) return expected;
  try {
    return new URL(requestedErrorCallbackURL).toString() === expected
      ? expected
      : undefined;
  } catch {
    return undefined;
  }
}

// Tells the unauthenticated login page which auth modes the server
// actually supports: whether email/password sign-up is enabled, which
// OAuth providers are configured, and (dev-no-mailer only) the fixed
// verification code to pre-fill. The client renders its form off this
// instead of an import.meta.env.DEV check, which was wrong whenever
// wrangler served a prod-built apps/web bundle from /dist.
//
// Must come BEFORE the /api/auth/* catch-all that hands the request
// off to Better-Auth, otherwise BA returns 404 for anything it doesn't
// own.
authRouter.get("/api/auth-modes", (c) => {
  // Optional social auth env keys may not be in the wrangler-generated `Env`
  // (they're discovered from `.dev.vars`), so read through an `unknown`
  // cast to keep this typechecking on fresh clones.
  const env = c.env as unknown as Record<string, unknown>;
  return c.json(getAuthModes(env));
});

authRouter.post("/api/auth/access-token", async (c) => {
  const auth = await createAuth(c.env, c.executionCtx.waitUntil.bind(c.executionCtx));
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  const accessSession = readAccessTokenSession(session);
  if (!accessSession) {
    const response = c.json({ error: "Unauthenticated" }, 401);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  const { onboardingLocale, selectedLocale } =
    await ensureAccessTokenUserProvisioned(c.env, accessSession, c.req.raw);
  const now = new Date();
  const userData = c.env.UserData.get(
    c.env.UserData.idFromName(accessSession.user.id),
  );
  // Locale is operational preference metadata in the user's own DB. A
  // temporary UserData failure must not block access-token issuance; manual
  // Agent starts still carry the request locale as their immediate fallback.
  c.executionCtx.waitUntil(
    getUserDb(accessSession.user.id, getUserDataManager(c.env))
      .then((db) =>
        // onboardingLocale already prefers the explicit selection when
        // one was sent (see getOnboardingLocale).
        setUserLanguagePreference(db, onboardingLocale, {
          // Accept-Language/default is only a bootstrap for old clients. It
          // must never overwrite an explicit app selection already stored.
          ifMissing: selectedLocale == null,
          observedAt: now,
        }),
      )
      .catch(() => undefined),
  );
  // Independent stores (control D1 vs the user's DO) — touch both in
  // parallel rather than serializing two round trips.
  await Promise.all([
    touchUserUpdatedAt(c.env.liaoran_control, accessSession.user.id, now),
    userData.touchUserActivity(now.toISOString()),
  ]);
  const issuedAt = Math.floor(now.getTime() / 1000);
  const token = await signAccessToken(
    c.env,
    {
      userId: accessSession.user.id,
      email: accessSession.user.email,
      name: accessSession.user.name,
      admin: isBackofficeAdminEmail(c.env, accessSession.user.email),
      sessionId: accessSession.sessionId,
    },
    { now: issuedAt },
  );
  const response = c.json({
    token,
    expiresAt: issuedAt + ACCESS_TOKEN_TTL_SECONDS,
  });
  response.headers.set("Cache-Control", "no-store");
  return appendSetCookies(response, [createAccessTokenCookie(c.env, token)]);
});

authRouter.on(["GET", "POST"], "/api/auth/*", async (c) => {
  const response = await (
    await createAuth(c.env, c.executionCtx.waitUntil.bind(c.executionCtx))
  ).handler(
    normalizeAuthHandlerRequest(c.req.raw),
  );
  const pathname = new URL(c.req.url).pathname;
  if (!shouldClearAccessTokenForAuthPath(pathname)) return response;
  return appendSetCookies(response, [createClearAccessTokenCookie(c.env)]);
});

authRouter.get("/oauth/finish", async (c) => {
  const callbackURL = c.req.query("callbackURL");
  if (!callbackURL) return c.text("callbackURL required", 400);

  const auth = await createAuth(c.env, c.executionCtx.waitUntil.bind(c.executionCtx));
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  const accessSession = readAccessTokenSession(session);
  if (!accessSession?.sessionToken) {
    const response = c.text("authentication required", 401);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  const location = appendSessionToOAuthRedirect(callbackURL, c.env, {
    token: accessSession.sessionToken,
    userId: accessSession.user.id,
  });
  if (!location) return c.text("invalid callbackURL", 400);

  const response = c.redirect(location, 302);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});

authRouter.get("/auth/callback", (c) => {
  // TRANSITIONAL: mobile OAuth now targets m.liaoran.com/auth/callback
  // directly (the session-append hook trusts it), so nothing new lands
  // here. This forwarder catches flows whose apex callbackURL was baked
  // into provider state before that deploy — forward ?token&userId,
  // never drop them (token storage is per-origin). Delete after a
  // release cycle.
  const response = c.redirect(
    MOBILE_WEB_AUTH_CALLBACK_URL + new URL(c.req.url).search,
    302,
  );
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});

// Mobile in-app browsers can't reach the JSON POST /sign-in/social
// endpoint, but they can follow a 302. This launcher does the POST
// server-side, copies the Set-Cookie (state cookie) onto a 302 to the
// provider's authorize URL — same response, same cookie jar, so the
// provider's callback later finds the state.
//
// Mobile clients launch this route directly after the user chooses a provider
// in the app, avoiding a second provider picker on the apex login page.
authRouter.get("/oauth/start/:provider{[a-z]+}", async (c) => {
  const provider = c.req.param("provider");
  const callbackURL = c.req.query("callbackURL");
  if (!callbackURL) return c.text("callbackURL required", 400);
  const errorCallbackURL = resolveOAuthErrorCallbackURL(
    callbackURL,
    provider,
    c.req.query("errorCallbackURL"),
  );
  if (!errorCallbackURL) return c.text("invalid callbackURL", 400);
  const finishCallbackURL = buildOAuthFinishCallbackURL(c.req.url, callbackURL);
  const auth = await createAuth(c.env, c.executionCtx.waitUntil.bind(c.executionCtx));
  const { response, headers } = await auth.api.signInSocial({
    body: {
      provider: provider as SocialAuthProvider,
      callbackURL: finishCallbackURL,
      errorCallbackURL,
    },
    returnHeaders: true,
  });
  if (!response?.url) return c.text("sign-in init failed", 502);
  const out = new Headers(headers);
  out.set("Location", response.url);
  return new Response(null, { status: 302, headers: out });
});

// Browser-side launcher for OAuth flows. The state cookie BA sets during
// sign-in/social must live in the same browser that gets redirected
// back from the provider, so the POST has to happen client-side. Spike-only
// — replace with a real signin component using better-auth's client SDK.
authRouter.get("/signin/:provider{[a-z]+}", (c) => {
  const provider = c.req.param("provider");
  return c.html(`<!doctype html>
<title>Sign in with ${provider}</title>
<button id="go" style="font:14px system-ui;padding:8px 16px">Sign in with ${provider}</button>
<pre id="out" style="font:12px ui-monospace;color:#666;margin-top:1em"></pre>
<script>
document.getElementById('go').onclick = async () => {
  const out = document.getElementById('out');
  out.textContent = 'requesting auth url...';
  try {
    const res = await fetch('/api/auth/sign-in/social', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: ${JSON.stringify(provider)}, callbackURL: '/' }),
      credentials: 'include',
    });
    const data = await res.json();
    if (!res.ok || !data.url) {
      out.textContent = 'sign-in failed: ' + JSON.stringify(data);
      return;
    }
    window.location.href = data.url;
  } catch (e) {
    out.textContent = 'error: ' + e.message;
  }
};
</script>`);
});
