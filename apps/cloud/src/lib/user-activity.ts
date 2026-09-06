import type { ControlDatabase } from "./control-db";
import { DAY_MS } from "@liaoran/shared";
import { drizzle } from "./control-db";
import { eq } from "drizzle-orm";
import { user } from "../db/control/schema";

export const SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS = 3 * DAY_MS;
export const USER_ACTIVITY_PREFERENCE_KEY = "system:last-active-at";

export async function touchUserUpdatedAt(
  controlDb: ControlDatabase,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!userId) return false;

  const result = await drizzle(controlDb)
    .update(user)
    .set({ updatedAt: now })
    .where(eq(user.id, userId))
    .returning({ id: user.id });
  return result.length > 0;
}

export function isUserActivityRecent(
  value: unknown,
  now: Date = new Date(),
): boolean {
  if (typeof value !== "string") return false;
  const lastActivityMs = new Date(value).getTime();
  if (!Number.isFinite(lastActivityMs)) return false;
  return (
    now.getTime() - lastActivityMs <= SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS
  );
}
