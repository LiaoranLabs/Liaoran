import {
  EntityPullResponseSchema,
  LOCAL_DB_SCHEMA_VERSION,
} from "@liaoran/shared";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ensureSyncMetadata } from "../src/sync/metadata";
import { queryTenant, tenantStore } from "./postgres-helpers";

function firstColumn(rows: unknown[][]): unknown[] {
  return rows.map((row) => row[0]);
}

describe("tenant sync metadata", () => {
  it("initializes tenant metadata and an empty canonical sync store", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));

    await stub.touchUserActivity(userId);

    expect(
      (await queryTenant(userId, "SELECT to_regclass('public._migrations')"))
        .rows,
    ).toEqual([[null]]);

    const tables = firstColumn(
      (
        await queryTenant(
          userId,
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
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
          await queryTenant(
            userId,
            "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workspace_file_shares' ORDER BY ordinal_position",
          )
        ).rows,
      ),
    ).toEqual([
      "tenant_key",
      "id",
      "owner_user_id",
      "path",
      "secret_verifier",
      "created_at",
    ]);

    const taskColumns = firstColumn(
      (
        await queryTenant(
          userId,
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tasks' ORDER BY ordinal_position",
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
        await queryTenant(
          userId,
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'agent_tasks' ORDER BY ordinal_position",
        )
      ).rows,
    );
    expect(agentTaskColumns).toContain("run_summary");
    expect(agentTaskColumns).not.toContain("clarify_summary");

    const tokenColumns = firstColumn(
      (
        await queryTenant(
          userId,
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'push_installations' ORDER BY ordinal_position",
        )
      ).rows,
    );
    expect(tokenColumns).toContain("claim_id");

    const agentColumns = firstColumn(
      (
        await queryTenant(
          userId,
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'agents' ORDER BY ordinal_position",
        )
      ).rows,
    );
    expect(agentColumns).not.toContain("email");

    expect(
      (
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'schema_version'",
        )
      ).rows,
    ).toEqual([[LOCAL_DB_SCHEMA_VERSION]]);
    expect(
      (
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'sync_generation'",
        )
      ).rows[0]?.[0],
    ).toMatch(/^[0-9a-f]{32}$/);
    expect(
      (await queryTenant(userId, "SELECT COUNT(*) FROM sync_ops")).rows,
    ).toEqual([[0]]);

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
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[JSON.stringify({ status: "complete" })]]);
  });

  it("initializes metadata idempotently without recreating a tenant's generation", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const store = tenantStore(userId);
    await ensureSyncMetadata(store);
    const before = await store.sql.raw(
      "SELECT key, value FROM sync_meta ORDER BY key",
    );
    await ensureSyncMetadata(store);
    expect(
      await store.sql.raw("SELECT key, value FROM sync_meta ORDER BY key"),
    ).toEqual(before);
  });

  it("enforces one share per owner/path within each tenant", async () => {
    const first = tenantStore(crypto.randomUUID());
    const second = tenantStore(crypto.randomUUID());
    const insert = (store: typeof first) =>
      store.sql.exec(
        "INSERT INTO workspace_file_shares (id, owner_user_id, path, secret_verifier, created_at) VALUES ($1, $2, $3, $4, $5)",
        crypto.randomUUID(),
        "owner",
        "/duplicate.txt",
        "verifier",
        new Date().toISOString(),
      );
    await insert(first);
    await expect(insert(first)).rejects.toMatchObject({ code: "23505" });
    await expect(insert(second)).resolves.toMatchObject({ rowsWritten: 1 });
  });

  it("does not create business tables in DO SQLite", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await stub.touchUserActivity(userId);
    await runInDurableObject(stub, async (_instance, state) => {
      const names = [
        ...state.storage.sql.exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table'",
        ),
      ].map((row) => row.name);
      expect(names).not.toContain("tasks");
      expect(names).not.toContain("workspace_file_shares");
      expect(names).not.toContain("_migrations");
    });
  });
});
