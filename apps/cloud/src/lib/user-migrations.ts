import migration_0000 from "../../migrations/user/0000_initial.sql";
import migration_0001 from "../../migrations/user/0001_panoramic_lizard.sql";
import migration_0002 from "../../migrations/user/0002_task_order_nums.sql";
import type { D1Manager } from "./d1-manager";

// Per-user-DB migration list. Manually maintained for now: each new
// drizzle-kit generate output gets a corresponding import + entry here.
// Order matters; matches migrations/user/meta/_journal.json.
type Migration = { tag: string; sql: string };
const TASK_ORDER_NUMS_MIGRATION_TAG = "0002_task_order_nums";

export const USER_MIGRATIONS: readonly Migration[] = [
  { tag: "0000_initial", sql: migration_0000 },
  // Adds projects.order_num for user-controlled sort.
  { tag: "0001_panoramic_lizard", sql: migration_0001 },
  // Adds tasks.order_nums for per-surface task ordering.
  { tag: "0002_task_order_nums", sql: migration_0002 },
];

const CREATE_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS _migrations (
    id TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )
`;

async function hasUserTaskOrderNumsColumn(
  d1: D1Manager,
  databaseId: string,
): Promise<boolean> {
  const { rows } = await d1.query(databaseId, "PRAGMA table_info(tasks)");
  return rows.some((row) => row[1] === "order_nums");
}

// Walks the user DB up to the latest schema. Idempotent and safe to
// call on every cold start of a worker isolate that hasn't yet seen
// the database. Three paths:
//   1. Empty DB → run all migrations from 0.
//   2. Empty _migrations but other tables exist → bootstrap path:
//      this DB was provisioned out-of-band. Claim migrations already
//      represented by its schema, then run newer additive migrations.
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
      const hasOrderNums = await hasUserTaskOrderNumsColumn(
        d1,
        databaseId,
      );
      const taskOrderNumsMigrationIndex = USER_MIGRATIONS.findIndex(
        (m) => m.tag === TASK_ORDER_NUMS_MIGRATION_TAG,
      );
      const migrationsToClaim = hasOrderNums
        ? USER_MIGRATIONS
        : USER_MIGRATIONS.slice(
            0,
            taskOrderNumsMigrationIndex === -1
              ? USER_MIGRATIONS.length
              : taskOrderNumsMigrationIndex,
          );
      for (const m of migrationsToClaim) {
        await d1.query(
          databaseId,
          "INSERT OR IGNORE INTO _migrations (id, applied_at) VALUES (?, ?)",
          [m.tag, Date.now()],
        );
        applied.add(m.tag);
      }
      if (hasOrderNums) return;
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
