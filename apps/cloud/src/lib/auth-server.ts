import {
  INTERNAL_AUTH_EMAIL_DOMAIN,
  PRIVACY_POLICY_VERSION,
} from "@liaoran/shared";
import { getPreferredLocale } from "@liaoran/shared/locales";
import {
  betterAuth,
  type BetterAuthOptions,
  type DBAdapter,
  type DBTransactionAdapter,
} from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  APIError,
  createAuthMiddleware,
  getIp,
  getOAuthState,
} from "better-auth/api";
import { bearer, emailOTP } from "better-auth/plugins";
import { and, eq } from "drizzle-orm";
import type { PostgresBinding } from "../db";
import { createGlobalDb } from "../db";
import * as schema from "../db/schema/global";
import { RESPONSE_LANGUAGE_HEADER } from "./agent-language";
import { reactivateAccount } from "./account-state";
import { verificationOtpEmail } from "./auth-emails";
import { allowOtpSend, OTP_SEND_PATHS } from "./auth-rate-limit";
import { base64UrlEncodeBytes, base64UrlEncodeJson } from "./base64url";
import { isEmailConfigured, sendEmail } from "./email";
import { log } from "./log";
import { isDevHttpOrigin, originOf, trustedFrontendOrigins } from "./origin";

import { acceptRegistrationAgreement } from "../services/ai-consent";

export const DEV_VERIFICATION_OTP = "000000";

const AGREEMENT_SIGN_IN_PATHS = new Set([
  "/sign-in/email-otp",
  "/sign-in/social",
]);

function agreementVersionOf(body: unknown): unknown {
  const value = body as {
    agreementVersion?: unknown;
    additionalData?: { agreementVersion?: unknown };
  } | null;
  return value?.agreementVersion ?? value?.additionalData?.agreementVersion;
}

export type AuthEnv = Pick<
  Env,
  "HYPERDRIVE" | "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL" | "IS_DEV"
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
    | "HYPERDRIVE"
  >
>;

type SocialAuthProviderId = "google" | "apple";

type BetterAuthSocialProviderConfig = {
  clientId: string;
  clientSecret: string;
  appBundleIdentifier?: string;
  audience?: string | string[];
  mapProfileToUser?: (profile: unknown) => Promise<BetterAuthMappedUser>;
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

export const APPLE_AUTH_ORIGIN = "https://appleid.apple.com";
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
  postgres: PostgresBinding | undefined,
  accountId: string,
): Promise<string | undefined> {
  if (!postgres) return undefined;
  const db = createGlobalDb(postgres, { schema });
  const [row] = await db
    .select({ email: schema.user.email })
    .from(schema.account)
    .innerJoin(schema.user, eq(schema.account.userId, schema.user.id))
    .where(
      and(
        eq(schema.account.providerId, "apple"),
        eq(schema.account.accountId, accountId),
        eq(schema.user.kind, "person"),
      ),
    )
    .limit(1);
  return row?.email ?? undefined;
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
  return (
    provider.isConfigured?.(env) ?? hasStaticClientCredentials(env, provider)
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
      (accountId) => findStoredAppleEmail(env.HYPERDRIVE, accountId),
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
    } catch {}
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

function isTrustedWebOAuthCallback(url: URL, env: TrustedOriginsEnv): boolean {
  if (url.pathname !== "/auth/callback") return false;
  if (url.origin === APEX_WEB_ORIGIN || url.origin === MOBILE_WEB_ORIGIN) {
    return true;
  }
  if (
    trustedFrontendOrigins(env.BETTER_AUTH_TRUSTED_ORIGINS).includes(url.origin)
  ) {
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

function normalizeRootCookieDomain(
  value: string | undefined,
): string | undefined {
  const domain = value?.trim().replace(/^\.+/, "").toLowerCase();
  if (!domain || domain === "localhost" || !domain.includes(".")) {
    return undefined;
  }
  return domain;
}

function inferLiaoranCookieDomain(
  authUrl: string | undefined,
): string | undefined {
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

type BackgroundTask = (promise: Promise<unknown>) => void;

export function personAuthAdapter<T extends DBAdapter | DBTransactionAdapter>(
  adapter: T,
): T {
  const personWhere = {
    field: "kind",
    value: "person",
    operator: "eq" as const,
    connector: "AND" as const,
  };
  const scoped = <P extends { model: string; select?: string[] }>(
    input: P,
  ): P => {
    const field =
      input.model === "user"
        ? "kind"
        : input.model === "session"
          ? "userId"
          : null;
    return field && input.select
      ? { ...input, select: [...new Set([...input.select, field])] }
      : input;
  };
  const person = (value: unknown) =>
    (value as { kind?: unknown } | null)?.kind === "person";
  const personSession = async (value: unknown): Promise<boolean> => {
    const userId = (value as { userId?: unknown } | null)?.userId;
    return (
      typeof userId === "string" &&
      Boolean(
        await adapter.findOne({
          model: "user",
          where: [{ field: "id", value: userId }, personWhere],
          select: ["id"],
        }),
      )
    );
  };
  const guarded = {
    ...adapter,
    findOne: async <R>(
      input: Parameters<DBAdapter["findOne"]>[0],
    ): Promise<R | null> => {
      const result = await adapter.findOne<R>(scoped(input));
      if (result && input.model === "user" && !person(result)) return null;
      return result &&
        input.model === "session" &&
        !(await personSession(result))
        ? null
        : result;
    },
    findMany: async <R>(
      input: Parameters<DBAdapter["findMany"]>[0],
    ): Promise<R[]> => {
      const results = await adapter.findMany<R>(scoped(input));
      if (input.model === "user") return results.filter(person);
      if (input.model !== "session") return results;
      const allowed = await Promise.all(results.map(personSession));
      return results.filter((_, index) => allowed[index]);
    },
  };
  return (
    "transaction" in adapter
      ? {
          ...guarded,
          transaction: <R>(
            run: (transaction: DBTransactionAdapter) => Promise<R>,
          ) =>
            adapter.transaction((transaction) =>
              run(personAuthAdapter(transaction)),
            ),
        }
      : guarded
  ) as T;
}

export async function createAuth(env: AuthEnv, waitUntil?: BackgroundTask) {
  const db = createGlobalDb(env.HYPERDRIVE, { schema });
  const crossSubDomainCookies = getCrossSubDomainCookieConfig(env);
  return betterAuth({
    database: (options: BetterAuthOptions) =>
      personAuthAdapter(
        drizzleAdapter(db, {
          provider: "pg",
          schema: {
            user: schema.user,
            session: schema.session,
            account: schema.account,
            verification: schema.verification,
          },
        })(options),
      ),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: getAuthBaseURL(env),
    disabledPaths: ["/update-user"],
    session: {
      expiresIn: 60 * 60 * 24 * 400,
      updateAge: 60 * 60 * 24,
    },
    user: {
      additionalFields: {
        kind: {
          type: "string",
          required: true,
          defaultValue: "person",
          input: false,
          returned: false,
        },
      },
    },

    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            if (!(await reactivateAccount(env.HYPERDRIVE, session.userId)))
              throw new APIError("UNAUTHORIZED", {
                code: "ACCOUNT_UNAVAILABLE",
                message: "Account is unavailable",
              });
          },
        },
      },
      user: {
        create: {
          before: async (user) => {
            return {
              data: {
                ...user,
                kind: "person",
                name: user.name?.trim()
                  ? user.name
                  : user.email.split("@")[0].trim(),
              },
            };
          },
        },
      },
    },

    plugins: [
      bearer(),
      emailOTP({
        otpLength: 6,
        expiresIn: 600,

        ...(emailUsesDevOtp(env)
          ? { generateOTP: () => DEV_VERIFICATION_OTP }
          : {}),
        sendVerificationOTP: async ({ email, otp }, ctx) => {
          if (!sendsOtpEmail(env)) {
            log.info("auth", "verification OTP not sent", { email, otp });
            return;
          }

          const locale = getPreferredLocale(
            ctx?.headers?.get(RESPONSE_LANGUAGE_HEADER) ??
              ctx?.headers?.get("accept-language"),
          );
          const { subject, html } = verificationOtpEmail(otp, locale);

          const send = sendEmail(env, { to: email, subject, html });
          if (waitUntil) waitUntil(send);
          else await send;
        },
      }),
    ],

    trustedOrigins: (request) => getTrustedAuthOrigins(request, env),

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (
          AGREEMENT_SIGN_IN_PATHS.has(ctx.path) &&
          agreementVersionOf(ctx.body) !== PRIVACY_POLICY_VERSION
        )
          throw new APIError("BAD_REQUEST", {
            code: "AGREEMENT_REQUIRED",
            message:
              "Please review and agree to the current terms and AI data processing before continuing.",
          });
        if (!OTP_SEND_PATHS.has(ctx.path) || !sendsOtpEmail(env)) return;
        const email = ctx.body?.email ?? ctx.body?.newEmail;
        if (typeof email !== "string") return;
        const allowed = await allowOtpSend(env.HYPERDRIVE, {
          email,
          ip: getIp(
            ctx.request ?? ctx.headers ?? new Headers(),
            ctx.context.options,
          ),
        });
        if (!allowed) {
          throw new APIError("TOO_MANY_REQUESTS", {
            code: "RATE_LIMITED",
            message: "Too many verification codes requested. Try again later.",
          });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const newSession = ctx.context?.newSession;
        const token = newSession?.session?.token;
        const userId = newSession?.user?.id;
        if (userId) {
          if (
            AGREEMENT_SIGN_IN_PATHS.has(ctx.path) ||
            ctx.path.startsWith("/callback/")
          ) {
            const version =
              agreementVersionOf(ctx.body) ??
              (await getOAuthState())?.agreementVersion;
            if (typeof version === "string")
              await acceptRegistrationAgreement(
                env.HYPERDRIVE,
                userId,
                version,
              );
          }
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

      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
      },
    },

    socialProviders: await buildSocialProviders(env),
  });
}

export function isEmailAuthEnabled(env: AuthEnv): boolean {
  return env.IS_DEV === "1" || isEmailConfigured(env);
}

export function emailUsesDevOtp(env: AuthEnv): boolean {
  return env.IS_DEV === "1";
}

function sendsOtpEmail(env: AuthEnv): boolean {
  return !emailUsesDevOtp(env) && isEmailConfigured(env);
}

export type AuthedUser = { id: string; email: string; name: string };
