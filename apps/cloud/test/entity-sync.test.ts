import { env } from "cloudflare:test";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  createTenantDb,
  getTenantDb,
  runEntitySyncTransaction,
  runEntityWrite,
  type EntitySyncStatement,
  type EntityWriteEffects,
} from "../src/db";
import * as schema from "../src/db/schema/tenant";
import { EntityStateTooLargeError } from "../src/sync/user-data";
import { tenantStore, queryTenant } from "./postgres-helpers";
import { fixture, insert, project } from "./sync-test-helpers";

describe("server writers use the shared sync action log", () => {
  it("publishes inserts, full updates, soft deletion and physical deletion", async () => {
    const f = fixture();
    const db = await getTenantDb(f.userId, env);
    const rows = await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .insert(schema.projects)
          .values({ id: "p", name: "first" })
          .returning(),
    });
    expect(rows[0]).toMatchObject({
      id: "p",
      name: "first",
      tenantKey: f.userId,
    });
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .update(schema.projects)
          .set({ name: "second" })
          .where(eq(schema.projects.id, "p"))
          .returning({ id: schema.projects.id }),
    });
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .update(schema.projects)
          .set({ deletedAt: "2026-09-01T00:00:00.000Z" })
          .where(eq(schema.projects.id, "p"))
          .returning({ id: schema.projects.id }),
    });
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .delete(schema.projects)
          .where(eq(schema.projects.id, "p"))
          .returning({ id: schema.projects.id }),
    });
    const delta = await f.deltas();
    expect(delta.actions.map((a) => a.action)).toEqual(["I", "U", "U", "D"]);
    expect(delta.actions[1]).toMatchObject({
      data: { id: "p", name: "second", status: "active" },
    });
    expect(delta.actions[2]?.data.deletedAt).toBe("2026-09-01T00:00:00.000Z");
    expect(delta.actions[3]?.data).toEqual({ id: "p" });
    expect(delta.actions.every((a) => a.clientTxId === undefined)).toBe(true);
  });

  it("reads immutable published state instead of hydrating mutable rows on pull", async () => {
    const f = fixture();
    await f.accepted([insert("projects", project("p", { name: "published" }))]);
    await tenantStore(f.userId).sql.exec(
      "UPDATE projects SET name = $1 WHERE id = $2",
      "unpublished",
      "p",
    );
    expect((await f.deltas()).actions[0]?.data.name).toBe("published");
  });

  it("publishes only returned refs and suppresses unchanged or absent writes", async () => {
    const f = fixture();
    const db = await getTenantDb(f.userId, env);
    await f.accepted([
      insert("projects", project("a")),
      insert("projects", project("b")),
    ]);
    const before = await f.deltas();
    for (const [id, name] of [
      ["a", "Project"],
      ["missing", "missing"],
    ] as const) {
      await runEntityWrite(db, {
        entity: "projects",
        statement: (tx) =>
          tx
            .update(schema.projects)
            .set({ name })
            .where(eq(schema.projects.id, id))
            .returning({ id: schema.projects.id }),
      });
    }
    expect((await f.deltas(before.lastSyncId)).actions).toEqual([]);
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .update(schema.projects)
          .set({ name: "changed" })
          .where(eq(schema.projects.id, "b"))
          .returning({ id: schema.projects.id }),
    });
    expect(
      (await f.deltas(before.lastSyncId)).actions.map((a) => a.modelId),
    ).toEqual(["b"]);
  });

  it("publishes both old and new composite keys for a server rename", async () => {
    const f = fixture();
    const db = await getTenantDb(f.userId, env);
    await f.accepted([
      insert("task_labels", { taskId: "t", labelName: "before" }),
    ]);
    const before = await f.deltas();
    await runEntityWrite(db, {
      entity: "task_labels",
      statement: (tx) =>
        tx
          .update(schema.taskLabels)
          .set({ labelName: "after" })
          .where(eq(schema.taskLabels.taskId, "t"))
          .returning({
            taskId: schema.taskLabels.taskId,
            labelName: schema.taskLabels.labelName,
          }),
      previousKeyFromReturned: [{ column: "taskId" }, { value: "before" }],
    });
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
    const f = fixture();
    const afterCommit = vi.fn(async () => {});
    const db = createTenantDb(tenantStore(f.userId), afterCommit);
    await f.accepted([insert("projects", project("p"))]);
    const baseline = await f.deltas();
    await expect(
      runEntitySyncTransaction(db, [
        {
          entity: "projects",
          statement: (tx) =>
            tx
              .insert(schema.projects)
              .values({ id: "rollback", name: "new" })
              .returning(),
        },
        {
          entity: "projects",
          statement: (tx) =>
            tx
              .update(schema.projects)
              .set({ isFocused: sql`2` })
              .where(eq(schema.projects.id, "p"))
              .returning(),
        },
      ]),
    ).rejects.toThrow();
    expect(
      (await queryTenant(f.userId, "SELECT id, is_focused FROM projects")).rows,
    ).toEqual([["p", null]]);
    expect((await f.deltas(baseline.lastSyncId)).actions).toEqual([]);
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it("rolls back an oversized canonical server write", async () => {
    const f = fixture();
    const db = await getTenantDb(f.userId, env);
    await expect(
      runEntityWrite(db, {
        entity: "projects",
        statement: (tx) =>
          tx
            .insert(schema.projects)
            .values({
              id: "p",
              name: "oversized",
              description: "\\".repeat(750_000),
            })
            .returning(),
      }),
    ).rejects.toBeInstanceOf(EntityStateTooLargeError);
    expect(
      (await queryTenant(f.userId, "SELECT COUNT(*) FROM projects")).rows,
    ).toEqual([[0]]);
    expect((await f.deltas()).actions).toEqual([]);
  });

  it("does not expose raw SQL and rejects ordinary entity or sync metadata writes", async () => {
    const db = await getTenantDb(crypto.randomUUID(), env);
    expect("execute" in db).toBe(false);
    for (const table of [
      schema.projects,
      schema.syncEntityChanges,
      schema.syncBatchReceipts,
      schema.syncTenantState,
    ]) {
      expect(() => db.delete(table)).toThrow(
        "requires its explicit write transaction",
      );
    }
    await expect(
      runEntityWrite(db, {
        entity: "projects",
        statement: (tx) =>
          tx.insert(schema.tasks).values({ title: "wrong table" }).returning(),
      }),
    ).rejects.toThrow("requires its explicit write transaction");
    await expect(
      runEntityWrite(db, {
        entity: "projects",
        statement: (tx) => tx.delete(schema.syncTenantState).returning(),
      }),
    ).rejects.toThrow("requires its explicit write transaction");
  });

  it("requires RETURNING primary keys before accepting an entity write", async () => {
    const f = fixture();
    const db = await getTenantDb(f.userId, env);
    await expect(
      runEntityWrite(db, {
        entity: "projects",
        // Invalid callers still fail closed at runtime.
        statement: (tx) =>
          tx
            .insert(schema.projects)
            .values({ id: "p", name: "missing returning" }) as never,
      }),
    ).rejects.toThrow();
    await expect(
      runEntityWrite(db, {
        entity: "projects",
        statement: (tx) =>
          tx
            .insert(schema.projects)
            .values({ id: "p", name: "missing key" })
            .returning({ name: schema.projects.name }),
      }),
    ).rejects.toThrow();
    expect(await db.select().from(schema.projects)).toEqual([]);
    expect((await f.deltas()).actions).toEqual([]);
  });

  it("rejects multiple executions in one entry and disables escaped queries", async () => {
    const f = fixture();
    const db = await getTenantDb(f.userId, env);
    let escaped: ReturnType<EntitySyncStatement["statement"]> | undefined;
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) => {
        escaped = tx
          .insert(schema.projects)
          .values({ id: "escaped", name: "late" })
          .returning();
        return tx
          .insert(schema.projects)
          .values({ id: "p", name: "published" })
          .returning();
      },
    });
    await expect(
      db.sqlTransaction(async () => await escaped!),
    ).rejects.toThrow();
    await expect(
      runEntityWrite(db, {
        entity: "projects",
        statement: (tx) => {
          const query = tx
            .update(schema.projects)
            .set({ name: "untracked" })
            .where(eq(schema.projects.id, "p"))
            .returning();
          const originalThen = query.then.bind(query);
          query.then = ((resolve, reject) =>
            originalThen(async () => {
              // Catching a second execution must not allow the first write to commit.
              await tx
                .insert(schema.projects)
                .values({ id: "extra", name: "extra" })
                .returning()
                .catch(() => []);
              return [];
            }).then(resolve, reject)) as typeof query.then;
          return query;
        },
      }),
    ).rejects.toThrow("exactly one query");
    expect(
      await db
        .select({ id: schema.projects.id, name: schema.projects.name })
        .from(schema.projects),
    ).toEqual([{ id: "p", name: "published" }]);
    expect((await f.deltas()).actions).toHaveLength(1);
  });

  it("notifies only after the business rows and sync log are committed", async () => {
    const userId = crypto.randomUUID();
    const afterCommit = vi.fn(async (effects: EntityWriteEffects) => {
      expect(
        (await queryTenant(userId, "SELECT id FROM projects")).rows,
      ).toEqual([["committed"]]);
      expect(
        (await queryTenant(userId, "SELECT COUNT(*) FROM sync_entity_changes"))
          .rows,
      ).toEqual([[1]]);
      expect(effects).toMatchObject({
        published: 1,
        changed: [{ entity: "projects", key: ["committed"] }],
      });
    });
    const db = createTenantDb(tenantStore(userId), afterCommit);
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .insert(schema.projects)
          .values({ id: "committed", name: "visible" })
          .returning(),
    });
    expect(afterCommit).toHaveBeenCalledOnce();
  });

  it("has no triggers, touch buffers, old log or mirrored sync memberships", async () => {
    const objects = await queryTenant(
      crypto.randomUUID(),
      "SELECT trigger_name AS name FROM information_schema.triggers WHERE trigger_schema = 'public' UNION ALL SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('sync_ops','sync_touched_entities','sync_group_memberships')",
    );
    expect(objects.rows).toEqual([]);
  });
});
