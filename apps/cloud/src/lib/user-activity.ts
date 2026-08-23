import { DAY_MS } from "@liaoran/shared";

/** Scheduled Agent work is admitted only while the account has been used
 * recently. The timestamp lives in the user's own SQLite store so the
 * scheduler can check it without a control-plane round trip. */
export const SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS = 3 * DAY_MS;
export const USER_ACTIVITY_PREFERENCE_KEY = "system:last-active-at";

export async function touchUserUpdatedAt(
  controlDb: D1Database,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!userId) return false;

  const result = await controlDb
    .prepare('update "user" set "updated_at" = ? where "id" = ?')
    .bind(now.getTime(), userId)
    .run();
  return result.meta.changes > 0 || result.meta.rows_written > 0;
}

/** The stored value has exactly one writer — UserData.touchUserActivity,
 * which always writes an ISO string — so only that format is accepted. */
export function isUserActivityRecent(
  value: unknown,
  now: Date = new Date(),
): boolean {
  if (typeof value !== "string") return false;
  const lastActivityMs = new Date(value).getTime();
  if (!Number.isFinite(lastActivityMs)) return false;
  return now.getTime() - lastActivityMs <= SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS;
}
