const REVIEW_ACCOUNT_EMAILS: ReadonlySet<string> = new Set([
  "reviewer-3@example.test",
  "reviewer-1@example.test",
]);

export type ReviewAccountEnv = {
  APP_REVIEW_LOGIN_CODES_JSON?: string;
  BACKOFFICE_ADMIN_EMAILS?: string;
  IS_DEV?: string;
};

export function reviewLoginCode(
  env: ReviewAccountEnv,
  input: { email: string; type: string },
): string | undefined {
  if (env.IS_DEV === "1" || input.type !== "sign-in") return undefined;
  const email = input.email.trim().toLowerCase();
  if (!REVIEW_ACCOUNT_EMAILS.has(email)) return undefined;
  if (
    env.BACKOFFICE_ADMIN_EMAILS?.split(",").some(
      (admin) => admin.trim().toLowerCase() === email,
    )
  )
    return undefined;
  const raw = env.APP_REVIEW_LOGIN_CODES_JSON;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return undefined;
  const codes = parsed as Record<string, unknown>;
  if (
    Object.entries(codes).some(
      ([account, code]) =>
        !REVIEW_ACCOUNT_EMAILS.has(account) ||
        typeof code !== "string" ||
        !/^\d{6}$/.test(code) ||
        code === "000000",
    )
  )
    return undefined;
  const code = codes[email];
  return typeof code === "string" ? code : undefined;
}
