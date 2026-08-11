import { LOCAL_DB_SCHEMA_VERSION } from "@liaoran/shared";
import initSql from "../../migrations/user/0000_init.sql";
import type { UserDataManager } from "./user-data-manager";

const USER_SCHEMA_INIT_ID = "0000_init";

/**
 * Append-only incremental migrations, hand-written (the user store has
 * no drizzle-kit journal). init.sql is the baseline: fresh stores run
 * it and then catch up through this list — the same path existing
 * stores take — so a schema change is exactly one entry here plus the
 * drizzle schema in @liaoran/shared. Never reorder entries.
 *
 * `up` runs synchronously inside the Durable Object (SqlStorage is
 * sync), at most once per store — DDL, backfills, and data fixes alike.
 *
 * SQUASHED 2026-08-09: the baseline was re-cut to absorb 0001–0004.
 * 0001's trigger_spec column now lives in init.sql; 0002–0004 were
 * data fixes that are no-ops on a fresh store. Already-migrated stores
 * keep their _migrations rows (harmless); a store that predates the
 * squash WITHOUT having applied all four is unsupported and must be
 * wiped/reprovisioned, same as a pre-init store. Future entries
 * continue at 0005 — never reuse a squashed id (old stores still hold
 * those rows and would silently skip the new entry).
 */
const USER_SCHEMA_MIGRATIONS: ReadonlyArray<{
  id: string;
  up: (sql: SqlStorage) => void;
}> = [];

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

/** Synchronous initializer used inside the owning UserData Durable Object.
 * Runs the frozen 0000_init.sql baseline if absent, then applies
 * pending USER_SCHEMA_MIGRATIONS — fresh and existing stores converge
 * through the same incremental path. Stores predating the baseline get
 * wiped and reprovisioned, not upgraded. */
export function ensureUserSqlInitialized(sql: SqlStorage): void {
  if (!hasTable(sql, "_migrations")) {
    sql.exec(initSql);
  } else if (!hasMigration(sql, USER_SCHEMA_INIT_ID)) {
    throw new Error(
      "UserData schema predates init.sql; wipe and reprovision this Durable Object",
    );
  }
  for (const migration of USER_SCHEMA_MIGRATIONS) {
    if (hasMigration(sql, migration.id)) continue;
    migration.up(sql);
    sql.exec(
      "INSERT INTO _migrations (id, applied_at) VALUES (?, ?)",
      migration.id,
      Date.now(),
    );
  }
  // The stored row mirrors the sync wire version. Derived from the code
  // constant here so migrations never have to remember to bump it (the
  // row is informational — pull/push validation compares the constant).
  sql.exec(
    "INSERT INTO sync_meta (key, value) VALUES ('schema_version', ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    LOCAL_DB_SCHEMA_VERSION,
  );
}
