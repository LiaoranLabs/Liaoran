import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import * as schema from "../src/db/schema/tenant";

import { getTenantDb, runTenantTransaction } from "../src/db";
import { PostgresStore } from "../src/db/postgres";
import { createTask } from "../src/services/task";
import {
  commitAgentTaskCursor,
  countAgentTaskChanges,
  readAgentTaskChanges,
} from "../src/sync/agent-cursor";

function directAccess() {
  const get = vi.fn(() => {
    throw new Error("plain SQL must not wake a Durable Object");
  });
  const namespace = new Proxy(env.UserData, {
    get(target, key) {
      if (key === "get" || key === "idFromName") return get;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    get,
    databaseEnv: { ...env, UserData: namespace },
  };
}

describe("direct tenant PostgreSQL access", () => {
  it("awaits lazy Drizzle callbacks inside the SQL transaction", async () => {
    const { databaseEnv, get } = directAccess();
    const db = await getTenantDb(crypto.randomUUID(), databaseEnv);
    await db.sqlTransaction(() =>
      db
        .insert(schema.userPreferences)
        .values({ key: "lazy", value: "committed" }),
    );
    expect(
      await db.sqlTransaction(() => db.select().from(schema.userPreferences)),
    ).toMatchObject([{ key: "lazy", value: "committed" }]);
    await expect(
      db.sqlTransaction(async () => {
        await db.sqlTransaction(() =>
          db.insert(schema.userPreferences).values({ key: "rolled-back" }),
        );
        throw new Error("abort lazy transaction");
      }),
    ).rejects.toThrow("abort lazy transaction");
    expect(await db.select().from(schema.userPreferences)).toHaveLength(1);
    expect(get).not.toHaveBeenCalled();
  });

  it("uses the user ID directly and issues no sync-head query for ordinary SQL", async () => {
    const { databaseEnv } = directAccess();
    const userId = crypto.randomUUID();
    const db = await getTenantDb(userId, databaseEnv);
    const trace = vi.spyOn(PostgresStore.prototype, "trace");
    try {
      await db.insert(schema.userPreferences).values({ key: "identity" });
      const rows = await db.select().from(schema.userPreferences);
      expect(rows).toMatchObject([{ tenantKey: userId, key: "identity" }]);
      expect(trace.mock.calls).toHaveLength(2);
      for (const table of [
        "sync_entity_changes",
        "sync_tenant_state",
        "sync_batch_receipts",
      ])
        expect(trace.mock.calls.map(([sql]) => sql).join("\n")).not.toContain(
          table,
        );
    } finally {
      trace.mockRestore();
    }
  });

  it("reads and commits agent cursors directly, including transaction rollback", async () => {
    const { databaseEnv, get } = directAccess();
    const db = await getTenantDb(crypto.randomUUID(), databaseEnv);
    const agentId = crypto.randomUUID();
    const agentTaskId = crypto.randomUUID();
    const read = {
      agentId,
      agentTaskId,
      limit: 10,
    } as const;
    const commit = { agentId, agentTaskId };
    await expect(
      db.sqlTransaction(async () => {
        await runTenantTransaction(db, (sql) =>
          readAgentTaskChanges(sql, read),
        );
        throw new Error("abort cursor");
      }),
    ).rejects.toThrow("abort cursor");
    expect(
      await runTenantTransaction(db, (sql) =>
        commitAgentTaskCursor(sql, commit),
      ),
    ).toBe(false);
    expect(
      await runTenantTransaction(db, (sql) => readAgentTaskChanges(sql, read)),
    ).toMatchObject({
      resetReason: "first_use",
    });
    expect(
      await runTenantTransaction(db, (sql) =>
        commitAgentTaskCursor(sql, commit),
      ),
    ).toBe(true);
    expect(
      await runTenantTransaction(db, (sql) =>
        countAgentTaskChanges(sql, agentId),
      ),
    ).toBe(0);
    expect(get).not.toHaveBeenCalled();
  });

  it("reads and writes non-sync data without waking a DO and isolates tenants", async () => {
    const { databaseEnv, get } = directAccess();
    const first = await getTenantDb(crypto.randomUUID(), databaseEnv);
    const second = await getTenantDb(crypto.randomUUID(), databaseEnv);
    await first.insert(schema.userPreferences).values({
      key: "test-direct",
      value: "private",
    });
    expect(await first.select().from(schema.userPreferences)).toMatchObject([
      { key: "test-direct", value: "private" },
    ]);
    expect(await second.select().from(schema.userPreferences)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });

  it("rolls back all statements and releases the transaction for subsequent reads", async () => {
    const { databaseEnv, get } = directAccess();
    const db = await getTenantDb(crypto.randomUUID(), databaseEnv);
    await expect(
      db.sqlTransaction(async () => {
        await db.insert(schema.userPreferences).values({ key: "first" });
        await db.insert(schema.userPreferences).values({ key: "second" });
        throw new Error("abort transaction");
      }),
    ).rejects.toThrow("abort transaction");
    expect(await db.select().from(schema.userPreferences)).toEqual([]);
    await db.sqlTransaction(async () => {
      await db.insert(schema.userPreferences).values({ key: "committed" });
    });
    expect(await db.select().from(schema.userPreferences)).toHaveLength(1);
    expect(get).not.toHaveBeenCalled();
  });

  it("does not let plain SQL bypass synchronized entity publication", async () => {
    const { databaseEnv, get } = directAccess();
    const db = await getTenantDb(crypto.randomUUID(), databaseEnv);
    expect(() => db.insert(schema.tasks)).toThrow();
    await expect(
      db.sqlTransaction(() => createTask(db, { title: "must publish" })),
    ).rejects.toThrow("Sync operations must use an entity sync transaction");
    expect(await db.select().from(schema.tasks)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });
});
