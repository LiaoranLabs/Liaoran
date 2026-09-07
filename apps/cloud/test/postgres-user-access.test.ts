import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { getUserDb } from "../src/lib/user-db";
import { createTask } from "../src/services/task";

function directAccess() {
  const get = vi.fn(() => {
    throw new Error("plain SQL must not wake a Durable Object");
  });
  const namespace = new Proxy(env.UserData, {
    get(target, key) {
      if (key === "get") return get;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    get,
    manager: getUserDataManager({ ...env, UserData: namespace }),
  };
}

describe("direct tenant PostgreSQL access", () => {
  it("reads and writes non-sync data without waking a DO and isolates tenants", async () => {
    const { manager, get } = directAccess();
    const first = await getUserDb(crypto.randomUUID(), manager);
    const second = await getUserDb(crypto.randomUUID(), manager);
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
    const { manager, get } = directAccess();
    const db = await getUserDb(crypto.randomUUID(), manager);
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
    const { manager, get } = directAccess();
    const db = await getUserDb(crypto.randomUUID(), manager);
    await expect(
      db.insert(schema.tasks).values({ title: "must publish" }),
    ).rejects.toThrow();
    await expect(
      db.sqlTransaction(() => createTask(db, { title: "must publish" })),
    ).rejects.toThrow("Sync operations must use an entity sync transaction");
    expect(await db.select().from(schema.tasks)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });
});
