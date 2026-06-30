/**
 * Auth surface. Better-Auth owns the full /api/auth/* tree (signup,
 * signin, signout, session, OAuth callback). The /signin/:provider
 * launcher is a tiny browser-side helper for spike testing — apps/web
 * uses better-auth's client SDK in production.
 */
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createAccessTokenCookie,
  createClearAccessTokenCookie,
  signAccessToken,
} from "../lib/access-token";
import {
  createAuth,
  isSocialAuthProviderConfigured,
  SOCIAL_AUTH_PROVIDERS,
  type SocialAuthProvider,
} from "../lib/auth-server";
import * as control from "../db/control/schema";
import { parseAdminEmailAllowlist } from "../lib/backoffice/admin";
import { touchBetterAuthSessionUpdatedAt } from "../lib/auth-session-touch";
import { getUserDataManager } from "../lib/user-data-manager";
import { provisionUser } from "../lib/provision";
import type { RouteEnv } from "../lib/with-auth";

export const authRouter = new Hono<{ Bindings: RouteEnv }>();

const ACCESS_TOKEN_CLEAR_AUTH_PREFIXES = [
  "/api/auth/sign-in",
  "/api/auth/sign-up",
  "/api/auth/callback",
  "/api/auth/sign-out",
] as const;

export function getConfiguredSocialProviders(
  env: Record<string, unknown>,
): SocialAuthProvider[] {
  return SOCIAL_AUTH_PROVIDERS.filter((provider) =>
    isSocialAuthProviderConfigured(env, provider),
  ).map((provider) => provider.id);
}

export function shouldClearAccessTokenForAuthPath(pathname: string): boolean {
  return ACCESS_TOKEN_CLEAR_AUTH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function appendSetCookie(response: Response, cookie: string): Response {
  const next = new Response(response.body, response);
  next.headers.append("Set-Cookie", cookie);
  return next;
}

type AccessTokenSession = {
  sessionId: string;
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
  const sessionToken = value?.session?.token;
  const sessionId = value?.session?.id;
  return {
    sessionId:
      typeof sessionToken === "string" && sessionToken
        ? sessionToken
        : typeof sessionId === "string" && sessionId
          ? sessionId
          : userId,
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
) {
  const db = drizzle(env.liaoran_control, { schema: control });
  const [entitlement] = await db
    .select({ userId: control.userEntitlements.userId })
    .from(control.userEntitlements)
    .where(eq(control.userEntitlements.userId, session.user.id))
    .limit(1);
  if (entitlement) return;

  await provisionUser(env.liaoran_control, getUserDataManager(env), {
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
  });
}

function isBackofficeAdminEmail(env: RouteEnv, email: string): boolean {
  return parseAdminEmailAllowlist(env).has(email.trim().toLowerCase());
}

// Tells the unauthenticated login page which auth modes the server
// actually supports. emailAndPassword is dev-only (gated on env.IS_DEV
// in auth-server.ts), so the client uses this to swap between the
// display-name dev form and the GitHub OAuth button — instead of the
// previous import.meta.env.DEV check, which was wrong whenever wrangler
// served a prod-built apps/web bundle from /dist.
//
// Must come BEFORE the /api/auth/* catch-all that hands the request
// off to Better-Auth, otherwise BA returns 404 for anything it doesn't
// own.
authRouter.get("/api/auth-modes", (c) => {
  // Optional social auth env keys may not be in the wrangler-generated `Env`
  // (they're discovered from `.dev.vars`), so read through an `unknown`
  // cast to keep this typechecking on fresh clones.
  const env = c.env as unknown as Record<string, unknown>;
  return c.json({
    emailAndPassword: c.env.IS_DEV === "1",
    socialProviders: getConfiguredSocialProviders(env),
  });
});

authRouter.post("/api/auth/access-token", async (c) => {
  const auth = await createAuth(c.env);
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  const accessSession = readAccessTokenSession(session);
  if (!accessSession) {
    const response = c.json({ error: "Unauthenticated" }, 401);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  await ensureAccessTokenUserProvisioned(c.env, accessSession);
  const now = new Date();
  await touchBetterAuthSessionUpdatedAt(c.env.liaoran_control, session, now);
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
  return appendSetCookie(response, createAccessTokenCookie(c.env, token));
});

authRouter.on(["GET", "POST"], "/api/auth/*", async (c) => {
  const response = await (await createAuth(c.env)).handler(c.req.raw);
  const pathname = new URL(c.req.url).pathname;
  if (!shouldClearAccessTokenForAuthPath(pathname)) return response;
  return appendSetCookie(response, createClearAccessTokenCookie(c.env));
});

// Mobile in-app browsers can't reach the JSON POST /sign-in/social
// endpoint, but they can follow a 302. This launcher does the POST
// server-side, copies the Set-Cookie (state cookie) onto a 302 to the
// provider's authorize URL — same response, same cookie jar, so the
// GitHub callback later finds the state.
authRouter.get("/oauth/start/:provider{[a-z]+}", async (c) => {
  const provider = c.req.param("provider");
  const callbackURL = c.req.query("callbackURL");
  if (!callbackURL) return c.text("callbackURL required", 400);
  const auth = await createAuth(c.env);
  const { response, headers } = await auth.api.signInSocial({
    body: { provider: provider as SocialAuthProvider, callbackURL },
    returnHeaders: true,
  });
  if (!response?.url) return c.text("sign-in init failed", 502);
  const out = new Headers(headers);
  out.set("Location", response.url);
  return new Response(null, { status: 302, headers: out });
});

// Browser-side launcher for OAuth flows. The state cookie BA sets during
// sign-in/social must live in the same browser that gets redirected
// back from GitHub, so the POST has to happen client-side. Spike-only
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
