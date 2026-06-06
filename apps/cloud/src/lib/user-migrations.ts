import migration_0000 from "../../migrations/user/0000_initial.sql";
import migration_0001 from "../../migrations/user/0001_smooth_madame_hydra.sql";
import migration_0002 from "../../migrations/user/0002_closed_raider.sql";
import migration_0003 from "../../migrations/user/0003_solid_mother_askani.sql";
import migration_0004 from "../../migrations/user/0004_living_tattoo.sql";
import type { D1Manager } from "./d1-manager";

// Per-user-DB migration list. Manually maintained for now: each new
// drizzle-kit generate output gets a corresponding import + entry here.
// Order matters; matches migrations/user/meta/_journal.json.
type Migration = { tag: string; sql: string };

export const USER_MIGRATIONS: readonly Migration[] = [
  { tag: "0000_initial", sql: migration_0000 },
  { tag: "0001_smooth_madame_hydra", sql: migration_0001 },
  { tag: "0002_closed_raider", sql: migration_0002 },
  { tag: "0003_solid_mother_askani", sql: migration_0003 },
  { tag: "0004_living_tattoo", sql: migration_0004 },
];

const CREATE_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS _migrations (
    id TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )
`;

async function markMigrationApplied(
  d1: D1Manager,
  databaseId: string,
  tag: string,
): Promise<void> {
  await d1.query(
    databaseId,
    "INSERT OR IGNORE INTO _migrations (id, applied_at) VALUES (?, ?)",
    [tag, Date.now()],
  );
}

// Walks the user DB up to the latest schema. Idempotent and safe to
// call on every cold start of a worker isolate that hasn't yet seen
// the database. First-release deployments only carry one canonical
// user schema migration; old service/database cleanup happens outside
// this runner.
export async function ensureUserDbCurrent(
  d1: D1Manager,
  databaseId: string,
): Promise<void> {
  await d1.query(databaseId, CREATE_MIGRATIONS_TABLE);

  const { rows: appliedRows } = await d1.query(
    databaseId,
    "SELECT id FROM _migrations",
  );
  const applied = new Set(appliedRows.map((r) => r[0] as string));

  for (const m of USER_MIGRATIONS) {
    if (applied.has(m.tag)) continue;
    await d1.query(databaseId, m.sql);
    await markMigrationApplied(d1, databaseId, m.tag);
  }
}
