import initSql from "../../migrations/user/init.sql";
import type { UserDataManager } from "./user-data-manager";

const USER_SCHEMA_INIT_ID = "init";

/**
 * AI_PROVIDER is now the sole runtime authority. The old per-user K/V row may
 * contain API keys, so delete it once per database — durably marked in
 * `_migrations` so the check never repeats after it has run.
 */
export const LEGACY_PROVIDER_SETTINGS_PURGE_ID = "purge-provider-settings";

function hasTable(sql: SqlStorage, table: string): boolean {
  return (
    [
      ...sql.exec(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        table,
      ),
    ].length > 0
  );
}

function hasMigration(sql: SqlStorage, id: string): boolean {
  return (
    [...sql.exec("SELECT 1 FROM _migrations WHERE id = ? LIMIT 1", id)]
      .length > 0
  );
}

function recordMigration(sql: SqlStorage, id: string): void {
  sql.exec(
    "INSERT INTO _migrations (id, applied_at) VALUES (?, ?)",
    id,
    Date.now(),
  );
}

/**
 * Initializes a fresh UserData database from the one canonical init script.
 * Existing pre-init stores are intentionally unsupported and must be wiped.
 */
export async function ensureUserDbInitialized(
  userData: UserDataManager,
  userDataId: string,
): Promise<void> {
  // UserData initializes its owned SqlStorage before executing this probe.
  await userData.query(userDataId, "SELECT 1");
}

/** Synchronous initializer used inside the owning UserData Durable Object. */
export function ensureUserSqlInitialized(sql: SqlStorage): void {
  if (!hasTable(sql, "_migrations")) {
    sql.exec(initSql);
    // Fresh databases have no legacy row to purge; mark it applied.
    recordMigration(sql, LEGACY_PROVIDER_SETTINGS_PURGE_ID);
    return;
  }
  if (!hasMigration(sql, USER_SCHEMA_INIT_ID)) {
    throw new Error(
      "UserData schema predates init.sql; wipe and reprovision this Durable Object",
    );
  }
  if (!hasMigration(sql, LEGACY_PROVIDER_SETTINGS_PURGE_ID)) {
    sql.exec("DELETE FROM user_preferences WHERE key = 'providers:settings'");
    recordMigration(sql, LEGACY_PROVIDER_SETTINGS_PURGE_ID);
  }
}
