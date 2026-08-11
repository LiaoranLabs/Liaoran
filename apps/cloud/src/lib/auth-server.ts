import { INTERNAL_AUTH_EMAIL_DOMAIN } from "@liaoran/shared";
import { getPreferredLocale } from "@liaoran/shared/locales";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { bearer, emailOTP } from "better-auth/plugins";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/control/schema";
import { RESPONSE_LANGUAGE_HEADER } from "./agent-language";
import { verificationOtpEmail } from "./auth-emails";
import { assertBetterAuthNewSessionIsEnabled } from "./backoffice/admin";
import { isEmailConfigured, sendEmail } from "./email";
import { log } from "./log";
import { isDevHttpOrigin, originOf, trustedFrontendOrigins } from "./origin";

// Dev without a mailer uses a fixed, always-known verification code so
// email sign-in works locally with no email service. Exposed to the
// client through /api/auth-modes (dev-only) so the code screen can
// pre-fill it.
export const DEV_VERIFICATION_OTP = "000000";

// Google/Apple credentials (and the SEND_EMAIL binding / EMAIL_FROM) are
// declared as optional rather than `Pick`ed from
// `Env` so the file typechecks on fresh clones whose `.dev.vars` (and
// therefore the wrangler-generated `Env`) don't include the keys yet.
// Once they land in `.dev.vars` / prod secrets, `env.GOOGLE_CLIENT_ID`
// resolves to a real string at runtime.
export type AuthEnv = Pick<
  Env,
  | "liaoran_control"
  | "BETTER_AUTH_SECRET"
  | "BETTER_AUTH_URL"
  | "IS_DEV"
> & {
  BETTER_AUTH_COOKIE_DOMAIN?: string;
  BETTER_AUTH_TRUSTED_ORIGINS?: string;
  SEND_EMAIL?: SendEmail;
  EMAIL_FROM?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string;
  APPLE_APP_BUNDLE_IDENTIFIER?: string;
};

type TrustedOriginsEnv = {
  BETTER_AUTH_URL?: string;
  BETTER_AUTH_TRUSTED_ORIGINS?: string;
  IS_DEV?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string;
};

type CookieDomainEnv = {
  BETTER_AUTH_COOKIE_DOMAIN?: string;
  BETTER_AUTH_URL?: string;
  IS_DEV?: string;
};

type AuthBaseUrlEnv = {
  BETTER_AUTH_URL?: string;
  IS_DEV?: string;
};

type SecureCookiesEnv = {
  IS_DEV?: string;
};

type CrossSubDomainCookieConfig = {
  enabled: true;
  domain: string;
};

type SessionRedirectPayload = {
  token: string | undefined;
  userId: string | undefined;
};

export const APEX_WEB_ORIGIN = "https://liaoran.com";
export const MOBILE_WEB_ORIGIN = "https://m.liaoran.com";

type AppleClientSecretInput = {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  issuedAt?: number;
};

type SocialProviderEnv = Partial<
  Pick<
    AuthEnv,
    | "GOOGLE_CLIENT_ID"
    | "GOOGLE_CLIENT_SECRET"
    | "APPLE_CLIENT_ID"
    | "APPLE_CLIENT_SECRET"
    | "APPLE_TEAM_ID"
    | "APPLE_KEY_ID"
    | "APPLE_PRIVATE_KEY"
    | "APPLE_APP_BUNDLE_IDENTIFIER"
    | "liaoran_control"
  >
>;

type SocialAuthProviderId = "google" | "apple";

type BetterAuthSocialProviderConfig = {
  clientId: string;
  clientSecret: string;
  appBundleIdentifier?: string;
  audience?: string | string[];
  mapProfileToUser?: (
    profile: unknown,
  ) => Promise<BetterAuthMappedUser>;
};

type AppleOAuthProfile = {
  sub: string;
  email?: string | null;
};

type BetterAuthMappedUser = {
  email?: string | null;
  emailVerified?: boolean;
};

type AppleEmailLookup = (accountId: string) => Promise<string | undefined>;

type BetterAuthSocialProviderExtraConfig = Omit<
  BetterAuthSocialProviderConfig,
  "clientId" | "clientSecret"
>;

type BetterAuthSocialProviders = Partial<
  Record<SocialAuthProviderId, BetterAuthSocialProviderConfig>
>;

type SocialAuthProviderConfig = {
  id: SocialAuthProviderId;
  clientIdKey: string;
  clientSecretKey: string;
  authOrigin?: string;
  isConfigured?: (env: Record<string, unknown>) => boolean;
  resolveClientSecret?: (env: SocialProviderEnv) => unknown;
  buildExtraConfig?: (
    env: SocialProviderEnv,
  ) => BetterAuthSocialProviderExtraConfig;
};

const APPLE_AUTH_ORIGIN = "https://appleid.apple.com";
const APPLE_CLIENT_SECRET_LIFETIME_SECONDS = 60 * 60 * 24 * 175;

let appleClientSecretCache:
  | {
      key: string;
      expiresAt: number;
      value: string;
    }
  | undefined;

function hasString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values));
}

export async function createApplePlaceholderEmail(
  accountId: string,
): Promise<string> {
  if (!hasString(accountId)) {
    throw new Error("Apple profile is missing a subject");
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(accountId),
  );
  return `apple-${base64UrlEncodeBytes(new Uint8Array(digest))}@${INTERNAL_AUTH_EMAIL_DOMAIN}`;
}

export async function findStoredAppleEmail(
  controlDb: D1Database | undefined,
  accountId: string,
): Promise<string | undefined> {
  if (!controlDb) return undefined;
  const db = drizzle(controlDb, { schema });
  const [row] = await db
    .select({ email: schema.user.email })
    .from(schema.account)
    .innerJoin(schema.user, eq(schema.account.userId, schema.user.id))
    .where(
      and(
        eq(schema.account.providerId, "apple"),
        eq(schema.account.accountId, accountId),
      ),
    )
    .limit(1);
  return row?.email;
}

export async function mapAppleProfileToUser(
  profile: AppleOAuthProfile,
  findExistingEmail: AppleEmailLookup,
): Promise<BetterAuthMappedUser> {
  if (hasString(profile.email)) return { email: profile.email };
  if (!hasString(profile.sub)) {
    throw new Error("Apple profile is missing a subject");
  }

  const storedEmail = await findExistingEmail(profile.sub);
  if (hasString(storedEmail)) {
    log.info("auth", "apple_email_fallback", { source: "stored" });
    return { email: storedEmail };
  }

  log.info("auth", "apple_email_fallback", { source: "placeholder" });
  return {
    email: await createApplePlaceholderEmail(profile.sub),
    emailVerified: false,
  };
}

function hasStaticClientCredentials(
  env: Record<string, unknown>,
  provider: Pick<SocialAuthProviderConfig, "clientIdKey" | "clientSecretKey">,
): boolean {
  return (
    hasString(env[provider.clientIdKey]) &&
    hasString(env[provider.clientSecretKey])
  );
}

export function isSocialAuthProviderConfigured(
  env: Record<string, unknown>,
  provider: SocialAuthProviderConfig,
): boolean {
  return provider.isConfigured?.(env) ?? hasStaticClientCredentials(env, provider);
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeJson(value: unknown): string {
  return base64UrlEncodeBytes(
    new TextEncoder().encode(JSON.stringify(value)),
  );
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const normalized = pem.trim().replace(/^"|"$/g, "").replace(/\\n/g, "\n");
  const base64 = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function createAppleClientSecret({
  clientId,
  teamId,
  keyId,
  privateKey,
  issuedAt = Math.floor(Date.now() / 1000),
}: AppleClientSecretInput): Promise<string> {
  const header = { alg: "ES256", kid: keyId };
  const payload = {
    iss: teamId,
    iat: issuedAt,
    exp: issuedAt + APPLE_CLIENT_SECRET_LIFETIME_SECONDS,
    aud: APPLE_AUTH_ORIGIN,
    sub: clientId,
  };
  const unsigned = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(payload)}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(privateKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
}

async function getAppleClientSecret(env: AuthEnv): Promise<string | undefined> {
  const appleClientId = env.APPLE_CLIENT_ID;
  const appleTeamId = env.APPLE_TEAM_ID;
  const appleKeyId = env.APPLE_KEY_ID;
  const applePrivateKey = env.APPLE_PRIVATE_KEY;
  if (!appleClientId || !appleTeamId || !appleKeyId || !applePrivateKey) {
    return env.APPLE_CLIENT_SECRET;
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const cacheKey = [
    appleClientId,
    appleTeamId,
    appleKeyId,
    applePrivateKey,
  ].join("\0");
  if (
    appleClientSecretCache?.key === cacheKey &&
    appleClientSecretCache.expiresAt - issuedAt > 60 * 60 * 24
  ) {
    return appleClientSecretCache.value;
  }

  const value = await createAppleClientSecret({
    clientId: appleClientId,
    teamId: appleTeamId,
    keyId: appleKeyId,
    privateKey: applePrivateKey,
    issuedAt,
  });
  appleClientSecretCache = {
    key: cacheKey,
    expiresAt: issuedAt + APPLE_CLIENT_SECRET_LIFETIME_SECONDS,
    value,
  };
  return value;
}

export async function resolveAppleClientSecretForAuth(
  env: Pick<
    AuthEnv,
    | "APPLE_CLIENT_ID"
    | "APPLE_CLIENT_SECRET"
    | "APPLE_TEAM_ID"
    | "APPLE_KEY_ID"
    | "APPLE_PRIVATE_KEY"
  >,
): Promise<string | undefined> {
  try {
    return await getAppleClientSecret(env as AuthEnv);
  } catch (error) {
    console.warn(
      "Apple sign-in disabled: could not generate Apple client secret.",
      error instanceof Error ? error.message : String(error),
    );
    return undefined;
  }
}

function buildAppleExtraConfig(
  env: SocialProviderEnv,
): BetterAuthSocialProviderExtraConfig {
  const mapProfileToUser = (profile: unknown) => {
    const record =
      profile && typeof profile === "object"
        ? (profile as Record<string, unknown>)
        : {};
    return mapAppleProfileToUser(
      {
        sub: typeof record.sub === "string" ? record.sub : "",
        email: typeof record.email === "string" ? record.email : undefined,
      },
      (accountId) => findStoredAppleEmail(env.liaoran_control, accountId),
    );
  };
  if (!hasString(env.APPLE_APP_BUNDLE_IDENTIFIER)) {
    return { mapProfileToUser };
  }
  const audience = hasString(env.APPLE_CLIENT_ID)
    ? uniqueStrings([env.APPLE_CLIENT_ID, env.APPLE_APP_BUNDLE_IDENTIFIER])
    : [env.APPLE_APP_BUNDLE_IDENTIFIER];
  return {
    appBundleIdentifier: env.APPLE_APP_BUNDLE_IDENTIFIER,
    audience,
    mapProfileToUser,
  };
}

// Single source of truth for the social OAuth providers we support.
// Provider-specific differences live on the entry so the generic auth
// builders do not need provider-id branches.
export const SOCIAL_AUTH_PROVIDERS: readonly SocialAuthProviderConfig[] = [
  {
    id: "google",
    clientIdKey: "GOOGLE_CLIENT_ID",
    clientSecretKey: "GOOGLE_CLIENT_SECRET",
  },
  {
    id: "apple",
    clientIdKey: "APPLE_CLIENT_ID",
    clientSecretKey: "APPLE_CLIENT_SECRET",
    authOrigin: APPLE_AUTH_ORIGIN,
    isConfigured: (env) =>
      hasString(env.APPLE_CLIENT_ID) &&
      (hasString(env.APPLE_CLIENT_SECRET) ||
        (hasString(env.APPLE_TEAM_ID) &&
          hasString(env.APPLE_KEY_ID) &&
          hasString(env.APPLE_PRIVATE_KEY))),
    resolveClientSecret: resolveAppleClientSecretForAuth,
    buildExtraConfig: buildAppleExtraConfig,
  },
];

export type SocialAuthProvider = (typeof SOCIAL_AUTH_PROVIDERS)[number]["id"];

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
  const providerEnv = env as Record<string, unknown>;
  for (const provider of SOCIAL_AUTH_PROVIDERS) {
    if (
      provider.authOrigin &&
      isSocialAuthProviderConfigured(providerEnv, provider)
    ) {
      origins.add(provider.authOrigin);
    }
  }
  if (request) {
    try {
      origins.add(new URL(request.url).origin);
    } catch {
      /* ignore malformed request URLs */
    }
    const requestOrigin = request.headers.get("Origin");
    if (requestOrigin && env.IS_DEV === "1") {
      origins.add(requestOrigin);
    }
  }
  return [...origins];
}

export function isNativeOAuthCallback(url: URL): boolean {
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
  if (url.origin === APEX_WEB_ORIGIN || url.origin === MOBILE_WEB_ORIGIN) {
    return true;
  }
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
  if (env.IS_DEV === "1") return undefined;
  const configured = normalizeRootCookieDomain(env.BETTER_AUTH_COOKIE_DOMAIN);
  const inferred = configured ?? inferLiaoranCookieDomain(env.BETTER_AUTH_URL);
  return inferred ? { enabled: true, domain: inferred } : undefined;
}

export function getAuthBaseURL(env: AuthBaseUrlEnv): string | undefined {
  if (env.IS_DEV === "1") return undefined;
  return env.BETTER_AUTH_URL;
}

export function getUseSecureCookies(
  env: SecureCookiesEnv,
): boolean | undefined {
  if (env.IS_DEV === "1") return false;
  return undefined;
}

// Builds Better-Auth's `socialProviders` config from the same registry
// that gates the public configured-provider list.
export async function buildSocialProviders(
  env: SocialProviderEnv,
): Promise<BetterAuthSocialProviders> {
  const providers: BetterAuthSocialProviders = {};
  const providerEnv = env as Record<string, unknown>;

  for (const provider of SOCIAL_AUTH_PROVIDERS) {
    const clientId = providerEnv[provider.clientIdKey];
    const clientSecret = provider.resolveClientSecret
      ? await provider.resolveClientSecret(env)
      : providerEnv[provider.clientSecretKey];
    if (hasString(clientId) && hasString(clientSecret)) {
      providers[provider.id] = {
        clientId,
        clientSecret,
        ...(provider.buildExtraConfig?.(env) ?? {}),
      };
    }
  }

  return providers;
}

// Wires Better-Auth against the control-plane D1 via the Drizzle
// adapter. Schema reuses the canonical user/session/account/verification
// tables we already shipped in step 1.
//
// Social OAuth providers are enabled when their credentials are present;
// email+password is always on for spike testing without the OAuth
// round-trip.
/** Cloudflare's request-scoped `waitUntil`, threaded so the OTP send
 * can run AFTER the auth response is returned without the runtime
 * cancelling the in-flight email send. Omitted (tests / non-request
 * callers) → the send is awaited inline. */
type BackgroundTask = (promise: Promise<unknown>) => void;

export async function createAuth(env: AuthEnv, waitUntil?: BackgroundTask) {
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
    baseURL: getAuthBaseURL(env),
    // The email-OTP flow creates first-time accounts with name "" (its
    // route does `name: name || ""` and our clients send none), and an
    // empty name renders as "Unknown user" everywhere authors show.
    // Default it to the email's local part; users can rename in
    // profile. Social sign-ins arrive with a real name and skip this.
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (user.name?.trim()) return;
            const localPart = user.email.split("@")[0].trim();
            if (!localPart) return;
            return { data: { ...user, name: localPart } };
          },
        },
      },
    },
    // Passwordless email auth: sign-in AND sign-up are the same OTP
    // flow. /sign-in/email-otp verifies the code, creating a verified
    // account for a new email or signing an existing one in — no
    // password anywhere. Bearer lets the mobile client exchange the
    // resulting session token for a Liaoran access JWT.
    plugins: [
      bearer(),
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        // Dev: fixed known code so local sign-in works offline. Prod
        // omits the key entirely — the plugin spreads options over its
        // default generator, so passing `generateOTP: undefined` would
        // clobber the default and throw "generateOTP is not a function".
        ...(emailUsesDevOtp(env)
          ? { generateOTP: () => DEV_VERIFICATION_OTP }
          : {}),
        sendVerificationOTP: async ({ email, otp }, ctx) => {
          // Dev never sends (fixed code, offline); a misconfigured prod
          // (no mailer) degrades to a logged no-op rather than a 500.
          if (emailUsesDevOtp(env) || !isEmailConfigured(env)) {
            log.info("auth", "verification OTP not sent", { email, otp });
            return;
          }
          // Localize the email to the caller's active locale — clients
          // tag the send request with x-liaoran-locale (mobile api client,
          // web auth client); Accept-Language is the browser fallback.
          const locale = getPreferredLocale(
            ctx?.headers?.get(RESPONSE_LANGUAGE_HEADER) ??
              ctx?.headers?.get("accept-language"),
          );
          const { subject, html } = verificationOtpEmail(otp, locale);
          // Keep the send off the auth response's critical path.
          // waitUntil keeps the worker alive to finish it; a plain
          // un-awaited send would be cancelled.
          const send = sendEmail(env, { to: email, subject, html });
          if (waitUntil) waitUntil(send);
          else await send;
        },
      }),
    ],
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
    // When the OAuth callback would redirect to a mobile/RNW callback URL,
    // the client picks up the Better Auth session token from the URL and
    // immediately exchanges it for a Liaoran access JWT.
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const newSession = ctx.context?.newSession;
        const token = newSession?.session?.token;
        const userId = newSession?.user?.id;
        if (userId) {
          await assertBetterAuthNewSessionIsEnabled(
            env.liaoran_control,
            userId,
          );
        }
        const headers = ctx.context?.responseHeaders;
        if (!headers) return;
        const location = headers.get("Location");
        if (!location) return;
        const nextLocation = appendSessionToOAuthRedirect(location, env, {
          token,
          userId,
        });
        if (nextLocation) headers.set("Location", nextLocation);
      }),
    },
    advanced: {
      useSecureCookies: getUseSecureCookies(env),
      ...(crossSubDomainCookies ? { crossSubDomainCookies } : {}),
      // Cloudflare puts the real client IP in cf-connecting-ip, not the
      // standard x-forwarded-for. Without this, rate limiting silently
      // skips every request ("could not determine client IP address").
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
      },
    },
    // No emailAndPassword: auth is passwordless (OTP only).
    socialProviders: await buildSocialProviders(env),
  });
}

/** Email OTP auth is available in dev (fixed dev OTP, no mailer needed)
 * or in any env where the mailer (SEND_EMAIL + EMAIL_FROM) is set. */
export function isEmailAuthEnabled(env: AuthEnv): boolean {
  return env.IS_DEV === "1" || isEmailConfigured(env);
}

/** Dev always uses the fixed known OTP and never sends — gated on
 * IS_DEV alone, independent of EMAIL_FROM (which lives in shared
 * wrangler vars, so it's present in dev too). Prod uses real random
 * codes delivered by the mailer. */
export function emailUsesDevOtp(env: AuthEnv): boolean {
  return env.IS_DEV === "1";
}

export type AuthedUser = { id: string; email: string; name: string };
