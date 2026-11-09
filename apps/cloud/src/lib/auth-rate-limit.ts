import { lt, sql } from "drizzle-orm";
import type { PostgresBinding } from "../db";
import { createGlobalDb } from "../db";
import { authRateLimits } from "../db/schema/global";

export const OTP_SEND_PATHS = new Set([
  "/email-otp/send-verification-otp",
  "/email-otp/request-password-reset",
  "/email-otp/request-email-change",
  "/forget-password/email-otp",
]);

export const OTP_SEND_WINDOW_MS = 60 * 60 * 1000;
export const OTP_SEND_LIMITS = { email: 5, ip: 30 };

export async function allowOtpSend(
  postgres: PostgresBinding,
  { email, ip }: { email: string; ip: string | null },
  now = new Date(),
): Promise<boolean> {
  const limits = new Map([
    [`otp:email:${email.trim().toLowerCase()}`, OTP_SEND_LIMITS.email],
    ...(ip ? [[`otp:ip:${ip}`, OTP_SEND_LIMITS.ip] as const] : []),
  ]);
  const expired = sql`${authRateLimits.windowStart} <= ${new Date(now.getTime() - OTP_SEND_WINDOW_MS).toISOString()}::timestamptz`;
  const rows = await createGlobalDb(postgres)
    .insert(authRateLimits)
    .values(
      [...limits.keys()].map((key) => ({ key, count: 1, windowStart: now })),
    )
    .onConflictDoUpdate({
      target: authRateLimits.key,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE ${authRateLimits.count} + 1 END`,
        windowStart: sql`CASE WHEN ${expired} THEN excluded.window_start ELSE ${authRateLimits.windowStart} END`,
      },
    })
    .returning({ key: authRateLimits.key, count: authRateLimits.count });
  return rows.every((row) => row.count <= limits.get(row.key)!);
}

export async function pruneAuthRateLimits(
  postgres: PostgresBinding,
  now = new Date(),
) {
  await createGlobalDb(postgres)
    .delete(authRateLimits)
    .where(
      lt(
        authRateLimits.windowStart,
        new Date(now.getTime() - OTP_SEND_WINDOW_MS),
      ),
    );
}
