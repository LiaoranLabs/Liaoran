import migration_0000 from "../../migrations/user/0000_initial.sql";
import migration_0001 from "../../migrations/user/0001_smooth_madame_hydra.sql";
import migration_0002 from "../../migrations/user/0002_closed_raider.sql";
import migration_0003 from "../../migrations/user/0003_billing_usage.sql";
import type { UserDataManager } from "./user-data-manager";

// UserData SQLite migration list. Manually maintained for now: each new
// drizzle-kit generate output gets a corresponding import + entry here.
// Order matters; matches migrations/user/meta/_journal.json.
type Migration = { tag: string; sql: string };

export const USER_MIGRATIONS: readonly Migration[] = [
  { tag: "0000_initial", sql: migration_0000 },
  { tag: "0001_smooth_madame_hydra", sql: migration_0001 },
  { tag: "0002_closed_raider", sql: migration_0002 },
  { tag: "0003_billing_usage", sql: migration_0003 },
];

const CREATE_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS _migrations (
    id TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )
`;

async function markMigrationApplied(
  userData: UserDataManager,
  userDataId: string,
  tag: string,
): Promise<void> {
  await userData.query(
    userDataId,
    "INSERT OR IGNORE INTO _migrations (id, applied_at) VALUES (?, ?)",
    [tag, Date.now()],
  );
}

function markSqlMigrationApplied(sql: SqlStorage, tag: string): void {
  sql.exec(
    "INSERT OR IGNORE INTO _migrations (id, applied_at) VALUES (?, ?)",
    tag,
    Date.now(),
  );
}

// Walks the UserData SQLite store up to the latest schema. Idempotent and safe to
// call on every cold start of a worker isolate that hasn't yet seen
// the store.
export async function ensureUserDbCurrent(
  userData: UserDataManager,
  userDataId: string,
): Promise<void> {
  await userData.query(userDataId, CREATE_MIGRATIONS_TABLE);

  const { rows: appliedRows } = await userData.query(
    userDataId,
    "SELECT id FROM _migrations",
  );
  const applied = new Set(appliedRows.map((r) => r[0] as string));

  for (const m of USER_MIGRATIONS) {
    if (applied.has(m.tag)) continue;
    await userData.query(userDataId, m.sql);
    await markMigrationApplied(userData, userDataId, m.tag);
  }
}

export function ensureUserSqlCurrent(sql: SqlStorage): void {
  sql.exec(CREATE_MIGRATIONS_TABLE);

  const appliedRows = [...sql.exec<{ id: string }>("SELECT id FROM _migrations")];
  const applied = new Set(appliedRows.map((row) => row.id));

  for (const migration of USER_MIGRATIONS) {
    if (applied.has(migration.tag)) continue;
    sql.exec(migration.sql);
    markSqlMigrationApplied(sql, migration.tag);
  }
}
