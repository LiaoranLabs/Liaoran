import { LOCAL_DB_SCHEMA_VERSION } from "@liaoran/shared";
import initSql from "../../migrations/user/init.sql";
import type { UserDataManager } from "./user-data-manager";

const USER_SCHEMA_INIT_ID = "init";

/**
 * Append-only incremental migrations, hand-written (the user store has
 * no drizzle-kit journal). init.sql is the frozen baseline: fresh
 * stores run it and then catch up through this list — the same path
 * existing stores take — so a schema change is exactly one entry here
 * plus the drizzle schema in @liaoran/shared. Never reorder entries.
 *
 * `up` runs synchronously inside the Durable Object (SqlStorage is
 * sync), at most once per store — DDL, backfills, and data fixes alike.
 */
const USER_SCHEMA_MIGRATIONS: ReadonlyArray<{
  id: string;
  up: (sql: SqlStorage) => void;
}> = [
  {
    id: "0001_task_trigger_spec",
    up(sql) {
      sql.exec("ALTER TABLE tasks ADD COLUMN trigger_spec text");
    },
  },
  {
    // Notifications left the sync entity catalog (device-fanout state,
    // served over HTTP + WS now). Their leftover ops MUST go: the Pull
    // path validates every op against the catalog schema and would
    // throw on an unknown entity. The business table stays — it is the
    // server-side source of truth for the bell.
    id: "0002_desync_notifications",
    up(sql) {
      sql.exec("DELETE FROM sync_ops WHERE entity = 'notifications'");
    },
  },
  {
    // The specialized Liaoran clarify flows were retired (41f36b16):
    // gtd-task-triage / gtd-inbox runs can no longer be created, and
    // the 'chat' kind never had a creator in the cloud rebuild. Any
    // still-open row of those kinds is a revival vector — pending rows
    // are claimable, discussion/awaiting_approval rows wake on a
    // comment or approval — so close them the way run superseding does
    // (status stopped + error + completedAt; GC then reclaims their
    // DOs). Terminal rows stay untouched: they are history.
    id: "0003_retire_legacy_run_kinds",
    up(sql) {
      sql.exec(
        "UPDATE agent_tasks SET status = 'stopped', " +
          "error = 'Run kind retired (Liaoran clarify flows removed)', " +
          "completed_at = ? " +
          "WHERE kind IN ('gtd-task-triage', 'gtd-inbox', 'chat') " +
          "AND status IN ('pending', 'running', 'discussion', 'awaiting_approval')",
        new Date().toISOString(),
      );
    },
  },
  {
    // Kind values renamed to the two real types: execution → task,
    // agent-chat → chat. Runs AFTER 0003, which already terminalized
    // the legacy task-bound 'chat' rows — renamed agent-chat rows are
    // the only live 'chat' rows afterwards. TaskMeta persisted inside
    // in-flight agent DOs still carries old strings; code normalizes
    // via normalizeRunKind.
    id: "0004_rename_run_kinds",
    up(sql) {
      sql.exec(
        "UPDATE agent_tasks SET kind = 'task' WHERE kind = 'execution'",
      );
      sql.exec(
        "UPDATE agent_tasks SET kind = 'chat' WHERE kind = 'agent-chat'",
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
 * Runs the frozen init.sql baseline if absent, then applies pending
 * USER_SCHEMA_MIGRATIONS — fresh and existing stores converge through
 * the same incremental path. Stores predating init.sql get wiped and
 * reprovisioned, not upgraded. */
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
