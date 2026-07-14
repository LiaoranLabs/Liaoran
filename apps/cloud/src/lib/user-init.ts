import initSql from "../../migrations/user/init.sql";
import type { UserDataManager } from "./user-data-manager";

const USER_SCHEMA_INIT_ID = "init";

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

function hasInitMarker(sql: SqlStorage): boolean {
  return (
    [
      ...sql.exec(
        "SELECT 1 FROM _migrations WHERE id = ? LIMIT 1",
        USER_SCHEMA_INIT_ID,
      ),
    ].length > 0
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
    return;
  }
  if (hasInitMarker(sql)) return;
  throw new Error(
    "UserData schema predates init.sql; wipe and reprovision this Durable Object",
  );
}
