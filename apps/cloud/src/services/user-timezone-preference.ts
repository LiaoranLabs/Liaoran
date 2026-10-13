import { isValidTimezone, TIMEZONE_HEADER } from "@liaoran/shared";
import { eq, sql } from "drizzle-orm";

import type { TenantDb } from "../db";
import * as schema from "../db/schema/tenant";

export const USER_TIMEZONE_PREFERENCE_KEY = "user:timezone";

function parseTimezone(value: unknown): string | null {
  return typeof value === "string" && value && isValidTimezone(value)
    ? value
    : null;
}

export function userTimezoneFromHeaders(headers: Headers): string | null {
  return parseTimezone(headers.get(TIMEZONE_HEADER)?.trim());
}

export async function getUserTimezonePreference(
  db: TenantDb,
): Promise<string | null> {
  const [row] = await db
    .select({ value: schema.userPreferences.value })
    .from(schema.userPreferences)
    .where(eq(schema.userPreferences.key, USER_TIMEZONE_PREFERENCE_KEY))
    .limit(1);
  return parseTimezone(row?.value);
}

export async function setUserTimezonePreference(
  db: TenantDb,
  timezone: string,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  await db
    .insert(schema.userPreferences)
    .values({ key: USER_TIMEZONE_PREFERENCE_KEY, value: timezone, updatedAt })
    .onConflictDoUpdate({
      target: [schema.userPreferences.tenantKey, schema.userPreferences.key],
      set: { value: timezone, updatedAt },
      setWhere: sql`${schema.userPreferences.value} is distinct from ${timezone}`,
    });
}
