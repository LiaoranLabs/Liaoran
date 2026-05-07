import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/control/schema";

export type AuthEnv = {
  liaoran_control: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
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
    emailAndPassword: { enabled: true },
    socialProviders:
      env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
        ? {
            github: {
              clientId: env.GITHUB_CLIENT_ID,
              clientSecret: env.GITHUB_CLIENT_SECRET,
            },
          }
        : {},
  });
}

export type AuthedUser = { id: string; email: string; name: string };
