import { LOCALE_HEADER } from "@liaoran/shared/locales";
import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { useUiStore } from "@/stores/ui";

const authClient = createAuthClient({
  baseURL: window.location.origin,


  plugins: [emailOTPClient()],
  fetchOptions: {




    onRequest: (ctx) => {
      ctx.headers.set(LOCALE_HEADER, useUiStore.getState().locale);
      return ctx;
    },
  },
});

export const { signIn, signOut, emailOtp } = authClient;
