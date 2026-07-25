/**
 * Transactional email via Cloudflare Email Service's send_email binding
 * (SEND_EMAIL), using the structured send() API. Used by Better Auth's
 * email-verification codes (auth-server.ts). No external API/secret, no
 * MIME building.
 *
 * Recipients: once a sending domain is onboarded to Email Service
 * (Workers Paid), it delivers to ANY recipient — what open-signup OTP
 * needs. Before onboarding, only verified destination addresses reach.
 * See wrangler.jsonc.
 *
 * EMAIL_FROM is the sending address (on the onboarded domain) and
 * doubles as the "email configured" signal — the SEND_EMAIL binding
 * exists in every env, so EMAIL_FROM being unset is what keeps dev on
 * the fixed 000000 code with no send. When either is absent, send is a
 * logged no-op returning `false` rather than throwing — an auth flow
 * that can't email should degrade, not 500.
 */
import { log } from "./log";

export interface EmailEnv {
  SEND_EMAIL?: SendEmail;
  EMAIL_FROM?: string;
}

export interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
}

export function isEmailConfigured(env: EmailEnv): boolean {
  return (
    !!env.SEND_EMAIL &&
    typeof env.EMAIL_FROM === "string" &&
    env.EMAIL_FROM.length > 0
  );
}

/** Parse "Name <addr@x>" (or a bare address) into the structured sender
 * the send() API expects. */
function parseFrom(from: string): EmailAddress {
  const match = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1] || "Liaoran", email: match[2].trim() };
  return { name: "Liaoran", email: from.trim() };
}

export async function sendEmail(
  env: EmailEnv,
  params: SendEmailParams,
): Promise<boolean> {
  if (!isEmailConfigured(env)) {
    log.warn("email", "send skipped: SEND_EMAIL/EMAIL_FROM not configured", {
      to: params.to,
      subject: params.subject,
    });
    return false;
  }

  try {
    await env.SEND_EMAIL!.send({
      from: parseFrom(env.EMAIL_FROM!),
      to: params.to,
      subject: params.subject,
      html: params.html,
    });
    return true;
  } catch (error) {
    log.critical("email", "send_email failed", {
      to: params.to,
      subject: params.subject,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
