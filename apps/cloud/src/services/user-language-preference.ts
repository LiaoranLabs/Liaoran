import { isLocale, LOCALE_HEADER, type Locale } from "@liaoran/shared/locales";
import { eq, lte } from "drizzle-orm";

import * as schema from "../db/user/schema";
import type { UserDb } from "../lib/user-db";

/** Canonical app locale selected by the user. This lives in UserData's
 * user_preferences table, never in the control DB. */
export const USER_LANGUAGE_PREFERENCE_KEY = "user:locale";

export type UserLanguagePreference = {
  locale: Locale;
  updatedAt: string;
};

export function parseUserLanguagePreference(
  value: unknown,
): Locale | null {
  return typeof value === "string" && isLocale(value) ? value : null;
}

export function userLanguagePreferenceFromHeaders(
  headers: Headers,
): Locale | null {
  return parseUserLanguagePreference(headers.get(LOCALE_HEADER)?.trim());
}

export async function getUserLanguagePreference(
  db: UserDb,
): Promise<UserLanguagePreference | null> {
  const [row] = await db
    .select({
      value: schema.userPreferences.value,
      updatedAt: schema.userPreferences.updatedAt,
    })
    .from(schema.userPreferences)
    .where(eq(schema.userPreferences.key, USER_LANGUAGE_PREFERENCE_KEY))
    .limit(1);
  const locale = parseUserLanguagePreference(row?.value);
  return locale && row
    ? { locale, updatedAt: row.updatedAt }
    : null;
}

export async function setUserLanguagePreference(
  db: UserDb,
  locale: Locale,
  options: { ifMissing?: boolean; observedAt?: Date } = {},
): Promise<void> {
  const updatedAt = (options.observedAt ?? new Date()).toISOString();
  const insert = db.insert(schema.userPreferences).values({
    key: USER_LANGUAGE_PREFERENCE_KEY,
    value: locale,
    updatedAt,
  });

  if (options.ifMissing) {
    await insert.onConflictDoNothing({
      target: schema.userPreferences.key,
    });
    return;
  }

  await insert.onConflictDoUpdate({
    target: schema.userPreferences.key,
    set: { value: locale, updatedAt },
    // An earlier request may finish after a later explicit selection. The
    // server-observed timestamp keeps that delayed write from rolling back
    // the newer account preference.
    setWhere: lte(schema.userPreferences.updatedAt, updatedAt),
  });
}
