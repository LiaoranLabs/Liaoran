/**
 * Email body for the OTP verification-code flow (email-otp plugin,
 * passwordless sign-in / sign-up). Copy lives in the shared i18n
 * dictionary (packages/shared/src/locales) under the `email.verify.*`
 * keys and is resolved for the recipient's app locale — auth-server.ts
 * derives that locale from the request's x-liaoran-locale header.
 * Minimal inline HTML: a heading, one line of context, and the code
 * shown large.
 */
import { defaultLocale, translate, type Locale } from "@liaoran/shared/locales";

interface AuthEmail {
  subject: string;
  html: string;
}

function layout(params: {
  lang: Locale;
  heading: string;
  body: string;
  code: string;
  expiry: string;
}): string {
  return `<!doctype html>
<html lang="${params.lang}">
  <body style="margin:0;background:#0f1011;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e5e7eb;">
    <div style="max-width:440px;margin:0 auto;background:#18191b;border:1px solid #2a2b2e;border-radius:12px;padding:28px;">
      <h1 style="margin:0 0 12px;font-size:18px;font-weight:600;color:#fafafa;">${params.heading}</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#a1a1aa;">${params.body}</p>
      <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#fafafa;background:#0f1011;border:1px solid #2a2b2e;border-radius:8px;padding:16px;text-align:center;">${params.code}</div>
      <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#71717a;">${params.expiry}</p>
    </div>
  </body>
</html>`;
}

export function verificationOtpEmail(
  code: string,
  locale: Locale = defaultLocale,
): AuthEmail {
  return {
    subject: translate(locale, "email.verify.subject").replace("{code}", code),
    html: layout({
      lang: locale,
      heading: translate(locale, "email.verify.heading"),
      body: translate(locale, "email.verify.body"),
      code,
      expiry: translate(locale, "email.verify.expiry"),
    }),
  };
}
