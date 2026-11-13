import type { RegistrationAgreement } from "./privacy.ts";
export const INTERNAL_AUTH_EMAIL_DOMAIN = "identity.invalid";

export type AuthFailureReason = "apple_email_unavailable" | "oauth_failed";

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

export function classifyAuthEmailError(
  error: unknown,
): AuthEmailErrorKey | null {
  const code = (readAuthErrorCode(error) ?? "").toUpperCase();
  if ((error as { status?: unknown } | null)?.status === 429)
    return "login.error.rateLimited";
  if (code.includes("OTP") || code.includes("VERIFICATION")) {
    return "login.error.invalidCode";
  }
  return null;
}

export type AuthEmailErrorKey =
  | "login.error.invalidCode"
  | "login.error.rateLimited";

export function isInternalAuthEmail(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const at = value.lastIndexOf("@");
  if (at < 1) return false;
  return value.slice(at + 1).toLowerCase() === INTERNAL_AUTH_EMAIL_DOMAIN;
}

export interface AuthModes {
  agreement?: RegistrationAgreement;
  emailAuth: boolean;
  socialProviders: string[];

  devVerificationCode?: string;
}

export const AUTH_MODES_STALE_TIME_MS = 5 * 60 * 1000;

export const LOGIN_SOCIAL_PROVIDERS = ["google", "apple"] as const;

export type LoginSocialProvider = (typeof LOGIN_SOCIAL_PROVIDERS)[number];

export const LOGIN_SOCIAL_LABEL_KEYS = {
  google: "login.continueWithGoogle",
  apple: "login.continueWithApple",
} as const satisfies Record<LoginSocialProvider, string>;
