import { getPreferredLocale } from "@liaoran/shared/locales";
import type { emailOTP } from "better-auth/plugins";
import { RESPONSE_LANGUAGE_HEADER } from "./agent-language";
import { verificationOtpEmail } from "./auth-emails";
import { isEmailConfigured, sendEmail, type EmailEnv } from "./email";
import { log } from "./log";
import { reviewLoginCode, type ReviewAccountEnv } from "./review-accounts";

export const DEV_VERIFICATION_OTP = "000000";

type EmailOtpEnv = EmailEnv & ReviewAccountEnv;

export function sendsOtpEmail(env: EmailOtpEnv): boolean {
  return env.IS_DEV !== "1" && isEmailConfigured(env);
}

export function createEmailOtpOptions(
  env: EmailOtpEnv,
  waitUntil?: (promise: Promise<unknown>) => void,
): Parameters<typeof emailOTP>[0] {
  return {
    otpLength: 6,
    expiresIn: 600,
    allowedAttempts: 3,
    generateOTP: (input) =>
      env.IS_DEV === "1"
        ? DEV_VERIFICATION_OTP
        : reviewLoginCode(env, input),
    sendVerificationOTP: async ({ email, otp, type }, ctx) => {
      if (reviewLoginCode(env, { email, type })) return;
      if (env.IS_DEV === "1") {
        log.info("auth", "verification OTP not sent", { email, otp });
        return;
      }
      if (!sendsOtpEmail(env)) return;
      const locale = getPreferredLocale(
        ctx?.headers?.get(RESPONSE_LANGUAGE_HEADER) ??
          ctx?.headers?.get("accept-language"),
      );
      const { subject, html } = verificationOtpEmail(otp, locale);
      const send = sendEmail(env, { to: email, subject, html });
      if (waitUntil) waitUntil(send);
      else await send;
    },
  };
}
