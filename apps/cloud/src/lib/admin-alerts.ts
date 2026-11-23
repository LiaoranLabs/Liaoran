import { parseAdminEmailAllowlist } from "./backoffice/admin";
import { sendEmail, type EmailEnv } from "./email";
import { escapeHtml } from "./html";

export async function emailAdmins(
  env: EmailEnv,
  subject: string,
  paragraphs: string[],
): Promise<void> {
  const email = {
    subject: `[Liaoran alert] ${subject}`,
    html: `<html lang="en"><body>${paragraphs.map((paragraph) => `<p style="white-space:pre-wrap">${escapeHtml(paragraph)}</p>`).join("")}</body></html>`,
  };
  await Promise.all(
    [...parseAdminEmailAllowlist(env)].map((to) =>
      sendEmail(env, { to, ...email }),
    ),
  );
}
