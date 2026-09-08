import { describe, expect, it } from "vitest";
import {
  executeEntitySqlBatch,
  executeTenantSql,
  EntityStateTooLargeError,
} from "../src/sync/user-data";
import { tenantStore, queryTenant } from "./postgres-helpers";
import { fixture, insert, project } from "./sync-test-helpers";

describe("server writers use the shared sync action log", () => {
  it("publishes inserts, full updates, soft deletion and physical deletion", async () => {
    const f = fixture();
    const write = (statement: string, values: string[]) =>
      f.stub.entityBatch(
        [{ entity: "projects", statement, values }],
        f.userId,
      );
    await write(
      "INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id",
      ["p", "first"],
    );
    await write(
      "UPDATE projects SET name = $1 WHERE id = $2 RETURNING id",
      ["second", "p"],
    );
    await write(
      "UPDATE projects SET deleted_at = $1 WHERE id = $2 RETURNING id",
      ["2026-09-01T00:00:00.000Z", "p"],
    );
    await write("DELETE FROM projects WHERE id = $1 RETURNING id", ["p"]);
    const delta = await f.deltas();
    expect(delta.actions.map((a) => a.action)).toEqual([
      "I",
      "U",
      "U",
      "D",
    ]);
    expect(delta.actions[1]).toMatchObject({
      data: { id: "p", name: "second", status: "active" },
    });
    expect(delta.actions[2]?.data.deletedAt).toBe(
      "2026-09-01T00:00:00.000Z",
    );
    expect(delta.actions[3]?.data).toEqual({ id: "p" });
    expect(delta.actions.every((a) => a.clientTxId === undefined)).toBe(
      true,
    );
  });

  it("reads immutable published state instead of hydrating mutable rows on pull", async () => {
    const f = fixture();
    await f.accepted([
      insert("projects", project("p", { name: "published" })),
    ]);
    await tenantStore(f.userId).sql.exec(
      "UPDATE projects SET name = $1 WHERE id = $2",
      "unpublished",
      "p",
    );
    expect((await f.deltas()).actions[0]?.data.name).toBe("published");
  });

  it("publishes only returned refs and suppresses unchanged or absent writes", async () => {
    const f = fixture();
    await f.accepted([
      insert("projects", project("a")),
      insert("projects", project("b")),
    ]);
    const before = await f.deltas();
    await f.stub.entityBatch(
      [
        {
          entity: "projects",
          statement:
            "UPDATE projects SET name = $1 WHERE id = $2 RETURNING id",
          values: ["Project", "a"],
        },
      ],
      f.userId,
    );
    await f.stub.entityBatch(
      [
        {
          entity: "projects",
          statement:
            "UPDATE projects SET name = $1 WHERE id = $2 RETURNING id",
          values: ["missing", "missing"],
        },
      ],
      f.userId,
    );
    expect((await f.deltas(before.lastSyncId)).actions).toEqual([]);
    await f.stub.entityBatch(
      [
        {
          entity: "projects",
          statement:
            "UPDATE projects SET name = $1 WHERE id = $2 RETURNING id",
          values: ["changed", "b"],
        },
      ],
      f.userId,
    );
    expect(
      (await f.deltas(before.lastSyncId)).actions.map((a) => a.modelId),
    ).toEqual(["b"]);
  });

  it("publishes both old and new composite keys for a server rename", async () => {
    const f = fixture();
    await f.accepted([
      insert("task_labels", { taskId: "t", labelName: "before" }),
    ]);
    const before = await f.deltas();
    await f.stub.entityBatch(
      [
        {
          entity: "task_labels",
          statement:
            "UPDATE task_labels SET label_name = $1 WHERE task_id = $2 RETURNING task_id, label_name",
          values: ["after", "t"],
          previousKeyFromReturned: [
            { column: "task_id" },
            { value: "before" },
          ],
        },
      ],
      f.userId,
    );
    const changed = (await f.deltas(before.lastSyncId)).actions;
    expect(changed).toHaveLength(2);
    expect(changed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "D",
          modelId: JSON.stringify(["t", "before"]),
        }),
        expect.objectContaining({
          action: "I",
          modelId: JSON.stringify(["t", "after"]),
          data: {
            id: JSON.stringify(["t", "after"]),
            taskId: "t",
            labelName: "after",
          },
        }),
      ]),
    );
  });

  it("rolls back all statements and action metadata on invalid canonical data", async () => {
    const f = fixture(),
      storage = tenantStore(f.userId);
    await f.accepted([insert("projects", project("p"))]);
    const baseline = await f.deltas();
    await expect(
      executeEntitySqlBatch({
        storage,
        operations: [
          {
            entity: "projects",
            statement:
              "INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id",
            values: ["rollback", "new"],
          },
          {
            entity: "projects",
            statement:
              "UPDATE projects SET is_focused = 2 WHERE id = $1 RETURNING id",
            values: ["p"],
          },
        ],
      }),
    ).rejects.toThrow();
    expect(
      (await queryTenant(f.userId, "SELECT id, is_focused FROM projects"))
        .rows,
    ).toEqual([["p", null]]);
    expect((await f.deltas(baseline.lastSyncId)).actions).toEqual([]);
  });

  it("rolls back an oversized canonical server write", async () => {
    const f = fixture(),
      storage = tenantStore(f.userId);
    await expect(
      executeEntitySqlBatch({
        storage,
        operations: [
          {
            entity: "projects",
            statement:
              "INSERT INTO projects (id, name, description) VALUES ($1, $2, $3) RETURNING id",
            values: ["p", "oversized", "\\".repeat(750_000)],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(EntityStateTooLargeError);
    expect(
      (await queryTenant(f.userId, "SELECT COUNT(*) FROM projects")).rows,
    ).toEqual([[0]]);
    expect((await f.deltas()).actions).toEqual([]);
  });

  it("rejects untracked writes, sync metadata changes and unsafe entity SQL", async () => {
    const storage = tenantStore(crypto.randomUUID());
    for (const statement of [
      "INSERT INTO projects (id, name) VALUES ('p','bad')",
      "DELETE FROM sync_entity_changes",
      "DELETE FROM sync_batch_receipts",
      "DELETE FROM sync_tenant_state",
      "UPDATE sync_tenant_state SET agent_cursors = '{}'::jsonb",
    ])
      await expect(
        executeTenantSql({ storage, statement }),
      ).rejects.toThrow();
    for (const statement of [
      "INSERT INTO projects (id, name) VALUES ('p','bad') RETURNING id; SELECT 1",
      'UPDATE "projects" SET name = "returning"',
      "UPDATE projects SET name = 'no returning'",
    ])
      await expect(
        executeEntitySqlBatch({
          storage,
          operations: [{ entity: "projects", statement }],
        }),
      ).rejects.toThrow();
  });

  it("has no triggers, touch buffers, old log or mirrored sync memberships", async () => {
    const userId = crypto.randomUUID();
    const objects = await queryTenant(
      userId,
      "SELECT trigger_name AS name FROM information_schema.triggers WHERE trigger_schema = 'public' UNION ALL SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('sync_ops','sync_touched_entities','sync_group_memberships')",
    );
    expect(objects.rows).toEqual([]);
  });
});
