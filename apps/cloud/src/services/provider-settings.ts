/**
 * Provider settings service — read/write per-provider connection config
 * (apiKey, baseUrl) in the per-user D1 K/V (`user_preferences`).
 *
 * Cloud rebuild port of apps/server/src/lib/provider-settings.ts. The
 * server kept a single JSON file under $LIAORAN_HOME; here the whole
 * record lives in one K/V row keyed `providers:settings`. Per-provider
 * mutations rewrite the full blob, which keeps reads cheap and avoids
 * a second key per provider.
 */
import { eq } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const PROVIDER_SETTINGS_KEY = "providers:settings";

export type ProviderSettings = Record<
  string,
  { apiKey?: string; baseUrl?: string }
>;

export type MaskedProviderSetting = {
  configured: boolean;
  baseUrl?: string;
  maskedKey?: string;
};

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

export async function readProviderSettings(
  db: Db,
): Promise<ProviderSettings> {
  const [row] = await db
    .select({ value: schema.userPreferences.value })
    .from(schema.userPreferences)
    .where(eq(schema.userPreferences.key, PROVIDER_SETTINGS_KEY))
    .limit(1);
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function writeProviderSettings(
  db: Db,
  all: ProviderSettings,
): Promise<void> {
  const now = sqliteNow();
  const value = JSON.stringify(all);
  await db
    .insert(schema.userPreferences)
    .values({ key: PROVIDER_SETTINGS_KEY, value, updatedAt: now })
    .onConflictDoUpdate({
      target: schema.userPreferences.key,
      set: { value, updatedAt: now },
    });
}

export async function setProviderSetting(
  db: Db,
  provider: string,
  partial: { apiKey?: string; baseUrl?: string },
): Promise<ProviderSettings> {
  const all = await readProviderSettings(db);
  all[provider] = { ...(all[provider] ?? {}), ...partial };
  await writeProviderSettings(db, all);
  return all;
}

export async function deleteProviderSetting(
  db: Db,
  provider: string,
): Promise<void> {
  const all = await readProviderSettings(db);
  delete all[provider];
  await writeProviderSettings(db, all);
}

/**
 * Read the provider settings table with secrets masked for client
 * display. Mirrors apps/server's `/ai/provider-settings` GET shape:
 * `{ [name]: { configured, baseUrl?, maskedKey? } }`. The auth shape
 * (api-key vs base-url) is decided by the registry in
 * `lib/ai-providers.ts` and reflected in which field is present.
 */
export async function readMaskedProviderSettings(
  db: Db,
): Promise<Record<string, MaskedProviderSetting>> {
  const all = await readProviderSettings(db);
  const masked: Record<string, MaskedProviderSetting> = {};
  for (const [name, s] of Object.entries(all)) {
    if (!s) continue;
    if (s.baseUrl) {
      masked[name] = { configured: true, baseUrl: s.baseUrl };
    } else if (s.apiKey) {
      masked[name] = {
        configured: true,
        maskedKey: `***${s.apiKey.slice(-4)}`,
      };
    }
  }
  return masked;
}
