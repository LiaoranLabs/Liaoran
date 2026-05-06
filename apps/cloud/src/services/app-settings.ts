/**
 * App settings service — read/write the global "app" config blob in
 * the per-user D1 K/V (`user_preferences`).
 *
 * Cloud rebuild port of apps/server/src/lib/app-settings.ts. The
 * server stored these as JSON on disk under $LIAORAN_HOME; in the
 * cloud the value lives per-user under the well-known key
 * `app:settings`. That key namespace mirrors how providers do it
 * (`providers:settings`) so future per-user app blobs can be added
 * without colliding with the GTD prefs already in the table.
 */
import { eq } from "drizzle-orm";
import {
  AppSettingsSchema,
  type AppSettings,
} from "@liaoran/shared";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const APP_SETTINGS_KEY = "app:settings";

const DEFAULT_APP_SETTINGS: AppSettings = {
  sandboxEnabled: true,
};

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

function normalizeAppSettings(value: unknown): AppSettings {
  return AppSettingsSchema.parse({
    ...DEFAULT_APP_SETTINGS,
    ...(value && typeof value === "object" ? value : {}),
  });
}

export async function readAppSettings(db: Db): Promise<AppSettings> {
  const [row] = await db
    .select({ value: schema.userPreferences.value })
    .from(schema.userPreferences)
    .where(eq(schema.userPreferences.key, APP_SETTINGS_KEY))
    .limit(1);
  if (!row?.value) return DEFAULT_APP_SETTINGS;
  try {
    return normalizeAppSettings(JSON.parse(row.value));
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export async function writeAppSettings(
  db: Db,
  partial: Partial<AppSettings>,
): Promise<AppSettings> {
  const current = await readAppSettings(db);
  const normalized = normalizeAppSettings({ ...current, ...partial });
  const now = sqliteNow();
  const value = JSON.stringify(normalized);
  await db
    .insert(schema.userPreferences)
    .values({ key: APP_SETTINGS_KEY, value, updatedAt: now })
    .onConflictDoUpdate({
      target: schema.userPreferences.key,
      set: { value, updatedAt: now },
    });
  return normalized;
}
