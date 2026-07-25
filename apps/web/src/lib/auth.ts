import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { useUiStore } from "@/stores/ui";

// Kept in sync with the cloud worker (agent-language.ts
// RESPONSE_LANGUAGE_HEADER) and the mobile api client.
const LOCALE_HEADER = "x-liaoran-locale";

const authClient = createAuthClient({
  baseURL: window.location.origin,
  // Passwordless email sign-in runs through the email-otp plugin
  // — see apps/cloud/src/lib/auth-server.ts.
  plugins: [emailOTPClient()],
  fetchOptions: {
    // Tag every auth request with the user's active locale so the server
    // sends verification-code emails in that language (auth-server.ts
    // sendVerificationOTP). Read at request time so a mid-session
    // language switch is reflected.
    onRequest: (ctx) => {
      ctx.headers.set(LOCALE_HEADER, useUiStore.getState().locale);
      return ctx;
    },
  },
});

export const { signIn, signOut, emailOtp } = authClient;
