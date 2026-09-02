import { env, runInDurableObject } from "cloudflare:test";
import {
  EntityPullResponseSchema,
  LOCAL_DB_SCHEMA_VERSION,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { ensureUserSqlInitialized } from "../src/lib/user-init";

function firstColumn(rows: unknown[][]): unknown[] {
  return rows.map((row) => row[0]);
}

describe("UserData init", () => {
  it("creates the final schema and an empty canonical sync store", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));

    await stub.query("SELECT 1");

    expect(
      (await stub.query("SELECT id FROM _migrations ORDER BY id")).rows,
    ).toEqual([["0000_init"], ["0001_workspace_file_shares"]]);

    const tables = firstColumn(
      (
        await stub.query(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
        )
      ).rows,
    );
    expect(tables).toEqual(
      expect.arrayContaining([
        "sandboxes",
        "sync_meta",
        "sync_ops",
        "tasks",
        "workspace_file_shares",
      ]),
    );

    expect(
      firstColumn(
        (
          await stub.query(
            "SELECT name FROM pragma_table_info('workspace_file_shares') ORDER BY cid",
          )
        ).rows,
      ),
    ).toEqual([
      "id",
      "owner_user_id",
      "path",
      "secret_verifier",
      "created_at",
    ]);

    const taskColumns = firstColumn(
      (
        await stub.query(
          "SELECT name FROM pragma_table_info('tasks') ORDER BY cid",
        )
      ).rows,
    );
    expect(taskColumns).toEqual(
      expect.arrayContaining([
        "agent_last_run_id",
        "agent_last_touched_at",
        "agent_reviewed_at",
        "trigger_spec",
      ]),
    );
    for (const legacyColumn of [
      "clarify_last_run_id",
      "clarify_last_touched_at",
      "clarify_reviewed_at",
    ]) {
      expect(taskColumns).not.toContain(legacyColumn);
    }

    const agentTaskColumns = firstColumn(
      (
        await stub.query(
          "SELECT name FROM pragma_table_info('agent_tasks') ORDER BY cid",
        )
      ).rows,
    );
    expect(agentTaskColumns).toContain("run_summary");
    expect(agentTaskColumns).not.toContain("clarify_summary");

    const tokenColumns = firstColumn(
      (
        await stub.query(
          "SELECT name FROM pragma_table_info('device_push_tokens') ORDER BY cid",
        )
      ).rows,
    );
    expect(tokenColumns).toContain("claim_id");

    const agentColumns = firstColumn(
      (
        await stub.query(
          "SELECT name FROM pragma_table_info('agents') ORDER BY cid",
        )
      ).rows,
    );
    expect(agentColumns).not.toContain("email");

    expect(
      (
        await stub.query(
          "SELECT value FROM sync_meta WHERE key = 'schema_version'",
        )
      ).rows,
    ).toEqual([[LOCAL_DB_SCHEMA_VERSION]]);
    expect(
      (
        await stub.query(
          "SELECT value FROM sync_meta WHERE key = 'sync_generation'",
        )
      ).rows[0]?.[0],
    ).toMatch(/^[0-9a-f]{32}$/);
    expect((await stub.query("SELECT COUNT(*) FROM sync_ops")).rows).toEqual([
      [0],
    ]);

    const pull = EntityPullResponseSchema.parse(
      await (
        await stub.fetch(
          new Request(
            `http://user-data/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
            {
              headers: {
                "content-type": "application/json",
                "x-liaoran-user-id": userId,
              },
            },
          ),
        )
      ).json(),
    );
    expect(pull).toMatchObject({
      mode: "diff",
      head: 0,
      nextSince: 0,
      changes: [],
    });
    expect(
      (
        await stub.query(
          "SELECT value FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[JSON.stringify({ status: "complete" })]]);
  });

  it("applies the complete workspace share schema in migration 0001", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));

    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec(`
        CREATE TABLE _migrations (
          id TEXT PRIMARY KEY,
          applied_at INTEGER NOT NULL
        );
        CREATE TABLE sync_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
      sql.exec(
        "INSERT INTO _migrations (id, applied_at) VALUES (?, ?)",
        "0000_init",
        Date.now(),
      );

      ensureUserSqlInitialized(sql);
      ensureUserSqlInitialized(sql);

      expect([
        ...sql.exec<{ id: string }>(
          "SELECT id FROM _migrations WHERE id = ?",
          "0001_workspace_file_shares",
        ),
      ]).toHaveLength(1);
      const shareIndex = [
        ...sql.exec<{ name: string; sql: string }>(
          `SELECT name, sql FROM sqlite_master
           WHERE type = 'index'
             AND tbl_name = 'workspace_file_shares'
             AND sql IS NOT NULL
           ORDER BY name`,
        ),
      ];
      expect(shareIndex.map((index) => index.name)).toEqual([
        "workspace_file_shares_owner_path_idx",
      ]);
      expect(shareIndex[0]?.sql).not.toMatch(/\bWHERE\b/i);
      const insertShare = (id: string) =>
        sql.exec(
          `INSERT INTO workspace_file_shares
            (id, owner_user_id, path, secret_verifier, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          id,
          userId,
          "/duplicate.txt",
          "signed-token-verifier",
          new Date().toISOString(),
        );
      expect(
        [
          ...sql.exec<{ name: string }>(
            "SELECT name FROM pragma_table_info('workspace_file_shares') ORDER BY cid",
          ),
        ].map((column) => column.name),
      ).toEqual([
        "id",
        "owner_user_id",
        "path",
        "secret_verifier",
        "created_at",
      ]);
      insertShare(crypto.randomUUID());
      expect(() => insertShare(crypto.randomUUID())).toThrow(/UNIQUE/i);
    });
  });

  it("rejects an existing pre-init schema instead of upgrading it", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));

    await runInDurableObject(stub, async (instance, state) => {
      state.storage.sql.exec(`
        CREATE TABLE _migrations (
          id TEXT PRIMARY KEY,
          applied_at INTEGER NOT NULL
        )
      `);
      state.storage.sql.exec(
        "INSERT INTO _migrations (id, applied_at) VALUES (?, ?)",
        "legacy",
        Date.now(),
      );

      expect(() => ensureUserSqlInitialized(state.storage.sql)).toThrow(
        "UserData schema predates init.sql; wipe and reprovision this Durable Object",
      );
      await expect(instance.alarm()).rejects.toThrow(
        "UserData schema predates init.sql; wipe and reprovision this Durable Object",
      );
      expect([
        ...state.storage.sql.exec(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tasks'",
        ),
      ]).toHaveLength(0);
    });
  });
});
