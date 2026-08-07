import {
  LOGIN_SOCIAL_PROVIDERS,
  normalizeAuthFailure,
  type AuthFailureReason,
} from "@liaoran/shared";
import { getPostAuthDestination, type AuthRedirectState } from "./auth-redirect";

export const SOCIAL_AUTH_PROVIDERS = LOGIN_SOCIAL_PROVIDERS;

export type SocialAuthProvider = (typeof SOCIAL_AUTH_PROVIDERS)[number];

export type SocialAuthFailure = {
  provider: SocialAuthProvider | null;
  reason: AuthFailureReason | null;
  redirectTo: string;
};

const AUTH_CALLBACK_QUERY_KEYS = [
  "error",
  "error_description",
  "provider",
  "redirectTo",
] as const;

function parseSocialAuthProvider(value: string | null): SocialAuthProvider | null {
  return SOCIAL_AUTH_PROVIDERS.find((provider) => provider === value) ?? null;
}

/**
 * Reads only the OAuth callback fields the login screen understands. A null
 * reason means the provider reported a user cancellation, which stays silent.
 */
export function parseSocialAuthFailure(search: string): SocialAuthFailure | null {
  const params = new URLSearchParams(search);
  const code = params.get("error");
  if (!code) return null;

  const provider = parseSocialAuthProvider(params.get("provider"));
  return {
    provider,
    reason: normalizeAuthFailure(code, provider),
    redirectTo: getPostAuthDestination({
      redirectTo: params.get("redirectTo"),
    }),
  };
}

/** Restores a validated destination after the provider replaced router state. */
export function restoreSocialAuthRedirectState(
  state: unknown,
  failure: SocialAuthFailure,
): AuthRedirectState {
  const existingState =
    state && typeof state === "object" && !Array.isArray(state) ? state : {};
  return { ...existingState, redirectTo: failure.redirectTo };
}

/** Removes consumed callback fields while preserving native handoff data. */
export function removeSocialAuthFailureParams(search: string): string {
  const params = new URLSearchParams(search);
  for (const key of AUTH_CALLBACK_QUERY_KEYS) params.delete(key);
  const nextSearch = params.toString();
  return nextSearch ? `?${nextSearch}` : "";
}

export function getSocialAuthErrorCallbackURL(
  origin: string,
  provider: SocialAuthProvider,
  state: unknown,
  currentSearch = "",
): string {
  const callbackURL = new URL("/login", origin);
  const params = new URLSearchParams(currentSearch);
  for (const key of AUTH_CALLBACK_QUERY_KEYS) params.delete(key);
  params.set("provider", provider);
  params.set("redirectTo", getPostAuthDestination(state));
  callbackURL.search = params.toString();
  return callbackURL.toString();
}
