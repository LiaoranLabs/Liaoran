import { LOCAL_DB_SCHEMA_VERSION } from "@liaoran/shared";
import initSql from "../../migrations/user/0000_init.sql";
import type { UserDataManager } from "./user-data-manager";

const USER_SCHEMA_INIT_ID = "0000_init";


const USER_SCHEMA_MIGRATIONS: ReadonlyArray<{
  id: string;
  up: (sql: SqlStorage) => void;
}> = [
  {
    id: "0001_workspace_file_shares",
    up: (sql) => {
      sql.exec(`CREATE TABLE IF NOT EXISTS workspace_file_shares (
        id TEXT PRIMARY KEY NOT NULL,
        owner_user_id TEXT NOT NULL,
        path TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        file_updated_at INTEGER NOT NULL,
        file_revision TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
        revoked_at TEXT
      )`);
      sql.exec(
        "CREATE INDEX IF NOT EXISTS workspace_file_shares_path_idx ON workspace_file_shares (path, revoked_at)",
      );
      sql.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS workspace_file_shares_one_active_path_idx
         ON workspace_file_shares (owner_user_id, path)
         WHERE revoked_at IS NULL`,
      );
    },
  },
];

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

export async function ensureUserDbInitialized(
  userData: UserDataManager,
  userDataId: string,
): Promise<void> {

  await userData.query(userDataId, "SELECT 1");
}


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



  sql.exec(
    "INSERT INTO sync_meta (key, value) VALUES ('schema_version', ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    LOCAL_DB_SCHEMA_VERSION,
  );
}
