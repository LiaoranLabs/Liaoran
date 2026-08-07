export const INTERNAL_AUTH_EMAIL_DOMAIN = "identity.invalid";

export type AuthFailureReason =
  | "apple_email_unavailable"
  | "oauth_failed";

const CANCELLED_AUTH_CODES = new Set([
  "access_denied",
  "err_request_canceled",
  "user_cancelled_authorize",
]);

const EMAIL_UNAVAILABLE_CODES = new Set([
  "email_not_found",
  "user_email_not_found",
]);

function normalizedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized || null;
}

export function normalizeAuthFailure(
  code: unknown,
  provider?: unknown,
): AuthFailureReason | null {
  const normalizedCode = normalizedString(code);
  if (!normalizedCode || CANCELLED_AUTH_CODES.has(normalizedCode)) return null;

  const normalizedProvider = normalizedString(provider);
  if (
    normalizedProvider === "apple" &&
    EMAIL_UNAVAILABLE_CODES.has(normalizedCode)
  ) {
    return "apple_email_unavailable";
  }

  return "oauth_failed";
}

function readCodeFromRecord(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const direct = normalizedString(record.code);
  if (direct) return direct;

  const nestedError = record.error;
  if (typeof nestedError === "string") return normalizedString(nestedError);
  if (nestedError && typeof nestedError === "object") {
    return normalizedString((nestedError as Record<string, unknown>).code);
  }
  return null;
}

export function readAuthErrorCode(error: unknown): string | null {
  const direct = readCodeFromRecord(error);
  if (direct) return direct;
  if (!error || typeof error !== "object") return null;
  return readCodeFromRecord((error as { body?: unknown }).body);
}

/** Map a Better Auth email-OTP error to a login-locale key, or null
 * when nothing specific matches (caller shows a generic failure).
 * Substring-matched because Better Auth's codes aren't a stable enum.
 * Shared so web and mobile can't drift — each applies its own `t`.
 * Built on {@link readAuthErrorCode}, which also normalizes nested
 * `body`/`error` code shapes. */
export function classifyAuthEmailError(error: unknown): AuthEmailErrorKey | null {
  const code = (readAuthErrorCode(error) ?? "").toUpperCase();
  if (code.includes("OTP") || code.includes("VERIFICATION")) {
    return "login.error.invalidCode";
  }
  return null;
}

/** The login-locale keys {@link classifyAuthEmailError} can return.
 * A subset of TranslationKey — both clients' `t` accept these. */
export type AuthEmailErrorKey = "login.error.invalidCode";

export function isInternalAuthEmail(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const at = value.lastIndexOf("@");
  if (at < 1) return false;
  return value.slice(at + 1).toLowerCase() === INTERNAL_AUTH_EMAIL_DOMAIN;
}

/** `/api/auth-modes` response — the contract both login screens render
 * from. Shared so the web and mobile logins can't drift. */
export interface AuthModes {
  emailAuth: boolean;
  socialProviders: string[];
  /** Dev-only fixed verification code, pre-filled on the code screen. */
  devVerificationCode?: string;
}

export const AUTH_MODES_STALE_TIME_MS = 5 * 60 * 1000;

/** The social providers the login screens offer, in display order.
 * Per-platform button styling stays in each client; the list and the
 * button labels are the shared contract. */
export const LOGIN_SOCIAL_PROVIDERS = ["google", "apple"] as const;

export type LoginSocialProvider = (typeof LOGIN_SOCIAL_PROVIDERS)[number];

export const LOGIN_SOCIAL_LABEL_KEYS = {
  google: "login.continueWithGoogle",
  apple: "login.continueWithApple",
} as const satisfies Record<LoginSocialProvider, string>;
