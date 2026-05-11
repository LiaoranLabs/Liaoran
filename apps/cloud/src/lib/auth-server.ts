import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/control/schema";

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
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};

// Wires Better-Auth against the control-plane D1 via the Drizzle
// adapter. Schema reuses the canonical user/session/account/verification
// tables we already shipped in step 1.
//
// GitHub OAuth is enabled when both client id + secret are present;
// email+password is always on for spike testing without the OAuth
// round-trip.
export function createAuth(env: AuthEnv) {
  const db = drizzle(env.liaoran_control, { schema });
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
    // Auto-trust the host the worker is actually being hit at. Better-Auth's
    // CSRF check compares the browser's Origin header against trustedOrigins;
    // a forged third-party request still has the attacker's origin in that
    // header, so this stays safe — but it removes the deploy footgun where
    // BETTER_AUTH_URL is unset / stale and every auth call rejects with
    // "Invalid origin".
    trustedOrigins: (request) => {
      const origins = new Set<string>();
      if (request) {
        try {
          origins.add(new URL(request.url).origin);
        } catch {
          /* ignore malformed request URLs */
        }
      }
      return [...origins];
    },
    advanced: {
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
