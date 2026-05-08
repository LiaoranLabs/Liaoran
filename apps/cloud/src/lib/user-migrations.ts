import migration_0000 from "../../migrations/user/0000_amused_corsair.sql";
import migration_0001 from "../../migrations/user/0001_absurd_overlord.sql";
import migration_0002 from "../../migrations/user/0002_equal_star_brand.sql";
import migration_0003 from "../../migrations/user/0003_modern_quasimodo.sql";
import migration_0004 from "../../migrations/user/0004_notification_overhaul.sql";
import migration_0005 from "../../migrations/user/0005_rename_liaoran_to_clarify.sql";
import type { D1Manager } from "./d1-manager";

// Per-user-DB migration list. Manually maintained for now: each new
// drizzle-kit generate output gets a corresponding import + entry here.
// Order matters; matches migrations/user/meta/_journal.json.
type Migration = { tag: string; sql: string };

export const USER_MIGRATIONS: readonly Migration[] = [
  { tag: "0000_amused_corsair", sql: migration_0000 },
  { tag: "0001_absurd_overlord", sql: migration_0001 },
  { tag: "0002_equal_star_brand", sql: migration_0002 },
  { tag: "0003_modern_quasimodo", sql: migration_0003 },
  { tag: "0004_notification_overhaul", sql: migration_0004 },
  { tag: "0005_rename_liaoran_to_clarify", sql: migration_0005 },
];

const CREATE_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS _migrations (
    id TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )
`;

// Walks the user DB up to the latest schema. Idempotent and safe to
// call on every cold start of a worker isolate that hasn't yet seen
// the database. Three paths:
//   1. Empty DB → run all migrations from 0.
//   2. Empty _migrations but other tables exist → bootstrap path:
//      this DB was provisioned out-of-band (step 2's one-shot SQL) and
//      already matches the latest baseline; claim all current
//      migrations as applied without re-running them.
//   3. Populated _migrations → run anything missing, in order.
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

  if (applied.size === 0) {
    const { rows: tableRows } = await d1.query(
      databaseId,
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name != '_cf_KV'",
    );
    if (tableRows.length > 0) {
      for (const m of USER_MIGRATIONS) {
        await d1.query(
          databaseId,
          "INSERT OR IGNORE INTO _migrations (id, applied_at) VALUES (?, ?)",
          [m.tag, Date.now()],
        );
      }
      return;
    }
  }

  for (const m of USER_MIGRATIONS) {
    if (applied.has(m.tag)) continue;
    await d1.query(databaseId, m.sql);
    await d1.query(
      databaseId,
      "INSERT INTO _migrations (id, applied_at) VALUES (?, ?)",
      [m.tag, Date.now()],
    );
  }
}
