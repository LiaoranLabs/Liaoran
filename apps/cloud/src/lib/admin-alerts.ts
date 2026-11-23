import { parseAdminEmailAllowlist } from "./backoffice/admin";
import { sendEmail, type EmailEnv } from "./email";
import { escapeHtml } from "./html";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export async function emailAdminAlert(
  env: EmailEnv,
  alert: Record<string, unknown>,
): Promise<number> {
  const message = text(alert.text);
  const summary =
    message.split(/\r?\n/)[0] ||
    text(alert.name) ||
    text(alert.alert_type) ||
    "Cloudflare alert";
  const email = {
    subject: `[Liaoran alert] ${summary.slice(0, 140)}`,
    html: `<html lang="en"><body><p style="white-space:pre-wrap">${escapeHtml(message || summary)}</p><pre style="white-space:pre-wrap">${escapeHtml(JSON.stringify(alert, null, 2).slice(0, 20_000))}</pre></body></html>`,
  };
  const sent = await Promise.all(
    [...parseAdminEmailAllowlist(env)].map((to) =>
      sendEmail(env, { to, ...email }),
    ),
  );
  return sent.filter(Boolean).length;
}
