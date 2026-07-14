import migration_0000 from "../../migrations/user/0000_init.sql";
import migration_0001 from "../../migrations/user/0001_agent_review_columns.sql";
import migration_0002 from "../../migrations/user/0002_agent_review_repair.sql";
import migration_0003 from "../../migrations/user/0003_sandboxes.sql";
import migration_0004 from "../../migrations/user/0004_entity_sync.sql";
import migration_0005 from "../../migrations/user/0005_push_token_claim.sql";
import migration_0006 from "../../migrations/user/0006_canonical_sync_payload.sql";
import type { UserDataManager } from "./user-data-manager";

// UserData SQLite migration list. Manually maintained for now: each new
// drizzle-kit generate output gets a corresponding import + entry here.
// Order matters; matches migrations/user/meta/_journal.json.
//
// NEVER amend an applied-anywhere migration in place — `wrangler dev`
// applies migrations to local user DBs immediately, and tags don't
// re-fire. Ship follow-up changes as a new tag (repair migrations run
// `tolerant` so they can no-op on DBs where the original already did
// the work).
//
// The chain was squashed to a single init before launch; DBs provisioned
// from the pre-squash chain (tags 0000_initial..0007_drop_user_foreign_keys)
// cannot upgrade and must be reprovisioned.
type Migration = {
  tag: string;
  sql: string;
  /** Run statement-by-statement, skipping statements that fail with
   * "duplicate column" / "no such column" — for repair migrations
   * whose statements are expected no-ops on already-correct DBs. */
  tolerant?: boolean;
};

export const USER_MIGRATIONS: readonly Migration[] = [
  { tag: "0000_init", sql: migration_0000 },
  { tag: "0001_agent_review_columns", sql: migration_0001 },
  { tag: "0002_agent_review_repair", sql: migration_0002, tolerant: true },
  { tag: "0003_sandboxes", sql: migration_0003 },
  { tag: "0004_entity_sync", sql: migration_0004 },
  { tag: "0005_push_token_claim", sql: migration_0005 },
  { tag: "0006_canonical_sync_payload", sql: migration_0006 },
];

const TOLERATED_MIGRATION_ERROR =
  /duplicate column name|no such column/i;

/** Split a tolerant migration into statements (comments stripped). */
function migrationStatements(sql: string): string[] {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function isToleratedMigrationError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const message = (current as { message?: unknown }).message;
    if (typeof message === "string" && TOLERATED_MIGRATION_ERROR.test(message)) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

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
    if (m.tolerant) {
      for (const statement of migrationStatements(m.sql)) {
        try {
          await userData.query(userDataId, statement);
        } catch (error) {
          if (!isToleratedMigrationError(error)) throw error;
        }
      }
    } else {
      await userData.query(userDataId, m.sql);
    }
    await markMigrationApplied(userData, userDataId, m.tag);
  }
}

export function ensureUserSqlCurrent(sql: SqlStorage): void {
  sql.exec(CREATE_MIGRATIONS_TABLE);

  const appliedRows = [...sql.exec<{ id: string }>("SELECT id FROM _migrations")];
  const applied = new Set(appliedRows.map((row) => row.id));

  for (const migration of USER_MIGRATIONS) {
    if (applied.has(migration.tag)) continue;
    if (migration.tolerant) {
      for (const statement of migrationStatements(migration.sql)) {
        try {
          sql.exec(statement);
        } catch (error) {
          if (!isToleratedMigrationError(error)) throw error;
        }
      }
    } else {
      sql.exec(migration.sql);
    }
    markSqlMigrationApplied(sql, migration.tag);
  }
}
