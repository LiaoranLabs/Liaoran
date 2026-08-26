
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
