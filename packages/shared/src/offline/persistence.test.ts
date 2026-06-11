import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QueryClient } from "@tanstack/react-query";

import {
  OFFLINE_CACHE_VERSION,
  buildPersistKey,
  createQueryCachePersistence,
  isPersistedQueryKey,
  reviveQueryData,
  type KeyValueStorage,
} from "./persistence.ts";

function memoryStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: async (key) => map.get(key) ?? null,
    setItem: async (key, value) => {
      map.set(key, value);
    },
    removeItem: async (key) => {
      map.delete(key);
    },
  };
}

const sampleTask = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Offline task",
  status: "inbox",
  kind: "user",
  dueDate: "2026-06-15T00:00:00.000Z",
  createdAt: "2026-06-10T00:00:00.000Z",
  updatedAt: "2026-06-10T00:00:00.000Z",
};

describe("offline persistence", () => {
  it("whitelists only the eager collection keys", () => {
    assert.equal(isPersistedQueryKey(["tasks-collection"]), true);
    assert.equal(isPersistedQueryKey(["projects-collection"]), true);
    assert.equal(isPersistedQueryKey(["sections-collection"]), true);
    assert.equal(isPersistedQueryKey(["labels-collection"]), true);
    assert.equal(isPersistedQueryKey(["comments-collection"]), false);
    assert.equal(isPersistedQueryKey(["tasks-query", { search: "" }]), false);
    assert.equal(isPersistedQueryKey(["billing-usage"]), false);
  });

  it("revives task rows into Date-bearing runtime shape", () => {
    const revived = reviveQueryData(["tasks-collection"], [sampleTask]) as Array<{
      dueDate: Date;
      createdAt: Date;
    }>;
    assert.ok(revived[0].dueDate instanceof Date);
    assert.ok(revived[0].createdAt instanceof Date);
  });

  it("passes non-task collections through in wire shape", () => {
    const rows = [{ id: "p1", name: "Inbox", createdAt: "2026-06-10T00:00:00Z" }];
    assert.equal(reviveQueryData(["projects-collection"], rows), rows);
  });

  it("scopes the persist key per user and cache version", () => {
    assert.equal(
      buildPersistKey("user-1"),
      `liaoran-offline:user-1:v${OFFLINE_CACHE_VERSION}`,
    );
  });

  it("persists whitelisted queries and restores them with revival", async () => {
    const storage = memoryStorage();
    const source = new QueryClient();
    source.setQueryData(["tasks-collection"], [sampleTask]);
    source.setQueryData(["projects-collection"], [{ id: "p1", name: "P" }]);
    source.setQueryData(["billing-usage"], { secret: true });

    const persistence = createQueryCachePersistence({
      queryClient: source,
      storage,
      persistKey: buildPersistKey("user-1"),
      throttleMs: 1,
    });
    await persistence.flush();

    const raw = storage.map.get(buildPersistKey("user-1"));
    assert.ok(raw, "snapshot written");
    assert.ok(!raw.includes("billing-usage"), "non-whitelisted keys excluded");

    const target = new QueryClient();
    const restored = createQueryCachePersistence({
      queryClient: target,
      storage,
      persistKey: buildPersistKey("user-1"),
    });
    await restored.restore();

    const tasks = target.getQueryData<Array<{ dueDate: Date }>>([
      "tasks-collection",
    ]);
    assert.ok(tasks, "tasks restored");
    assert.ok(tasks[0].dueDate instanceof Date, "dates revived");
    assert.deepEqual(target.getQueryData(["projects-collection"]), [
      { id: "p1", name: "P" },
    ]);
    assert.equal(target.getQueryData(["billing-usage"]), undefined);
  });

  it("drops snapshots from a different cache version", async () => {
    const storage = memoryStorage();
    const key = buildPersistKey("user-1");
    storage.map.set(
      key,
      JSON.stringify({ version: -1, persistedAt: 0, state: { queries: [], mutations: [] } }),
    );

    const target = new QueryClient();
    const persistence = createQueryCachePersistence({
      queryClient: target,
      storage,
      persistKey: key,
    });
    await persistence.restore();

    assert.equal(storage.map.has(key), false, "stale snapshot removed");
  });

  it("drops a query whose rows no longer parse instead of poisoning boot", async () => {
    const storage = memoryStorage();
    const source = new QueryClient();
    source.setQueryData(["tasks-collection"], [{ not: "a task" }]);
    source.setQueryData(["projects-collection"], [{ id: "p1", name: "P" }]);
    const writer = createQueryCachePersistence({
      queryClient: source,
      storage,
      persistKey: "k",
    });
    await writer.flush();

    const target = new QueryClient();
    const reader = createQueryCachePersistence({
      queryClient: target,
      storage,
      persistKey: "k",
    });
    await reader.restore();

    assert.equal(target.getQueryData(["tasks-collection"]), undefined);
    assert.ok(target.getQueryData(["projects-collection"]), "valid query survives");
  });

  it("writes snapshots on cache changes after start()", async () => {
    const storage = memoryStorage();
    const client = new QueryClient();
    const persistence = createQueryCachePersistence({
      queryClient: client,
      storage,
      persistKey: "k",
      throttleMs: 1,
    });
    const stop = persistence.start();
    client.setQueryData(["tasks-collection"], [sampleTask]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    assert.ok(storage.map.get("k")?.includes("tasks-collection"));
  });
});
