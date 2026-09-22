import { SYNC_ENTITY_ROW_SCHEMAS } from "@liaoran/shared";
import { describe, expect, it, vi } from "vitest";
import {
  executeEntityMutation,
  SyncMutationRequestSchema,
} from "../src/sync/mutate";
import { TenantSyncStorage } from "../src/sync/engine-adapter";
import {
  getEntitySyncHead,
  pruneSyncHistory,
  readSyncHistoryPrunedThrough,
} from "../src/sync/state";
import { queryTenant, tenantStore } from "./postgres-helpers";
import {
  fixture,
  insert,
  update,
  remove,
  task,
  project,
  NOW,
  type Mutation,
} from "./sync-test-helpers";

describe("sync mutations with tenant atomic adapters", () => {
  it("syncs an explicit task schedule atomically and retains it on unrelated edits", async () => {
    const f = fixture();
    await f.accepted([
      insert(
        "tasks",
        task("schedule", {
          dueDate: "2026-09-24T01:00:00.000Z",
          time: "09:00",
          timezone: "Asia/Shanghai",
        }),
      ),
    ]);
    await f.accepted([update("tasks", "schedule", { title: "Renamed" })]);
    expect((await f.deltas()).actions.at(-1)?.data).toMatchObject({
      dueDate: "2026-09-24T01:00:00.000Z",
      time: "09:00",
      timezone: "Asia/Shanghai",
    });
    await f.accepted([
      update("tasks", "schedule", {
        dueDate: "2026-09-24T15:59:59.999Z",
        time: null,
        timezone: "Asia/Shanghai",
      }),
    ]);
    expect((await f.deltas()).actions.at(-1)?.data).toMatchObject({
      dueDate: "2026-09-24T15:59:59.999Z",
      time: null,
      timezone: "Asia/Shanghai",
    });
  });

  it("preserves the 10,000-operation atomic limit independently of the HTTP byte limit", () => {
    const transactions = Array.from({ length: 10_000 }, (_, index) => ({
      clientId: "client",
      clientTxId: String(index),
      modelName: "projects",
      modelId: String(index),
      action: "DELETE",
      payload: {},
    }));
    expect(
      SyncMutationRequestSchema.safeParse({
        batchId: "group",
        transactions,
      }).success,
    ).toBe(true);
    expect(
      SyncMutationRequestSchema.safeParse({
        batchId: "group",
        transactions: [
          ...transactions,
          { ...transactions[0]!, clientTxId: "10000" },
        ],
      }).success,
    ).toBe(false);
  });
  it("commits an atomic group and returns a shared acknowledgement fence", async () => {
    const f = fixture();
    const result = await f.accepted([
      insert("projects", project("p")),
      insert("tasks", task("t")),
    ]);
    expect(result.success).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(
      result.results.every((r) => r.success && r.syncId === result.lastSyncId),
    ).toBe(true);
    const delta = await f.deltas();
    expect(delta.actions.map((a) => [a.modelName, a.action])).toEqual([
      ["projects", "I"],
      ["tasks", "I"],
    ]);
    expect(delta.actions[0]?.clientId).toBe(f.clientId);
  });

  it("merges field patches and publishes complete canonical UPDATE data", async () => {
    const f = fixture();
    await f.accepted([
      insert("projects", project("p", { description: "original" })),
    ]);
    await f.accepted([update("projects", "p", { name: "new name" })]);
    await f.accepted([
      update("projects", "p", { description: "offline edit" }),
    ]);
    expect((await f.deltas()).actions.at(-1)).toMatchObject({
      action: "U",
      data: {
        id: "p",
        name: "new name",
        description: "offline edit",
        status: "active",
      },
    });
  });

  it("retries a lost response without reverting a later edit", async () => {
    const f = fixture();
    await f.accepted([insert("projects", project("p"))]);
    const request = f.request([
      update("projects", "p", { name: "first edit" }),
    ]);
    const accepted = await (await f.send(request)).json();
    await f.accepted([update("projects", "p", { name: "later edit" })]);
    expect(await (await f.send(request)).json()).toEqual(accepted);
    expect(
      (await queryTenant(f.userId, "SELECT name FROM projects")).rows,
    ).toEqual([["later edit"]]);
    expect((await f.deltas()).actions).toHaveLength(3);
  });

  it("restores committed callback effects when delivery fails before reaching UserData", async () => {
    const f = fixture();
    const storage = tenantStore(f.userId);
    const otherClient = fixture(f.userId);
    await otherClient.accepted([
      { ...insert("projects", project("unrelated")), clientTxId: "no-op" },
    ]);
    const request = f.request([
      insert(
        "tasks",
        task("reminder", { dueDate: "2026-10-01T09:00:00.000Z" }),
      ),
      insert(
        "comments",
        SYNC_ENTITY_ROW_SCHEMAS.comments.parse({
          id: "mention",
          taskId: "reminder",
          userId: f.userId,
          text: "Please review",
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
      insert("task_labels", { taskId: "reminder", labelName: "📁/标签" }),
      { ...remove("tasks", ["no-op-target"]), clientTxId: "no-op" },
    ]);
    const committed = await executeEntityMutation({ storage, request });
    const afterEntityWrite = vi
      .fn<(execution: typeof committed) => Promise<void>>()
      .mockRejectedValueOnce(new Error("RPC did not reach UserData"))
      .mockResolvedValue(undefined);
    await expect(afterEntityWrite(committed)).rejects.toThrow(
      "RPC did not reach UserData",
    );
    await f.accepted([
      update("tasks", "reminder", { title: "later edit" }),
      insert("tasks", task("no-op-target")),
    ]);
    const before = await f.deltas();
    const retried = await executeEntityMutation({ storage, request });
    await afterEntityWrite(retried);
    expect(retried).toEqual(committed);
    expect(retried.changed).toEqual([
      { entity: "tasks", key: ["reminder"] },
      { entity: "comments", key: ["mention"] },
      { entity: "task_labels", key: ["reminder", "📁/标签"] },
    ]);
    expect(retried.published).toBe(3);
    expect(afterEntityWrite).toHaveBeenLastCalledWith(retried);
    expect(await (await f.send(request)).json()).toEqual(committed.result);
    expect(await f.deltas()).toEqual(before);
    expect(
      (
        await queryTenant(
          f.userId,
          "SELECT title FROM tasks WHERE id = 'reminder'",
        )
      ).rows,
    ).toEqual([["later edit"]]);
  });

  it("does not turn acknowledged no-ops into callback effects on receipt replay", async () => {
    const f = fixture();
    const storage = tenantStore(f.userId);
    const request = f.request([remove("tasks", ["later-created"])]);
    const committed = await executeEntityMutation({ storage, request });
    await f.accepted([insert("tasks", task("later-created"))]);
    const replay = await executeEntityMutation({ storage, request });
    expect(replay).toEqual(committed);
    expect(replay).toMatchObject({ published: 0, changed: [] });
    expect((await f.deltas()).actions).toHaveLength(1);
  });

  it("recovers receipt effects across global identity gaps from other tenants", async () => {
    const f = fixture();
    const other = fixture();
    const storage = tenantStore(f.userId);
    const request = f.request([
      insert("projects", project("first")),
      insert("projects", project("second")),
    ]);
    const appendAction = TenantSyncStorage.prototype.appendAction;
    let interleaved = false;
    const append = vi
      .spyOn(TenantSyncStorage.prototype, "appendAction")
      .mockImplementation(async function (input) {
        const change = await appendAction.call(this, input);
        if (input.clientId === f.clientId && !interleaved) {
          interleaved = true;
          await executeEntityMutation({
            storage: tenantStore(other.userId),
            request: other.request(
              Array.from({ length: 4 }, (_, index) =>
                insert("projects", project(`other-${index}`)),
              ),
            ),
          });
        }
        return change;
      });
    try {
      const committed = await executeEntityMutation({ storage, request });
      const replay = await executeEntityMutation({ storage, request });
      expect(replay).toEqual(committed);
      expect(replay.changed).toEqual([
        { entity: "projects", key: ["first"] },
        { entity: "projects", key: ["second"] },
      ]);
      expect((await f.deltas()).actions).toHaveLength(2);
    } finally {
      append.mockRestore();
    }
  });

  it("binds receipts to the whole immutable request and transaction identities", async () => {
    const f = fixture();
    const request = f.request([insert("projects", project("p"))]);
    expect((await f.send(request)).status).toBe(200);
    const changed = structuredClone(request);
    changed.transactions[0]!.payload.name = "different";
    expect((await f.send(changed)).status).toBe(409);
    const regrouped = structuredClone(request);
    regrouped.batchId = crypto.randomUUID();
    expect((await f.send(regrouped)).status).toBe(409);
    expect((await f.deltas()).actions).toHaveLength(1);
  });

  it("reconstructs ordered atomic acknowledgements including no-op operations from compact receipts", async () => {
    const f = fixture();
    const request = f.request([
      insert("projects", project("p")),
      remove("projects", ["already-missing"]),
      update("projects", "p", { name: "first edit" }),
    ]);
    const accepted = await (await f.send(request)).json();
    const [stored] = await tenantStore(f.userId).sql.exec<{
      operation_ids: string[];
      ack_position: number;
      generation: string;
    }>(
      "SELECT operation_ids, ack_position, generation FROM sync_batch_receipts WHERE client_id = $1 AND batch_id = $2",
      f.clientId,
      request.batchId,
    );
    expect(stored?.operation_ids).toEqual(
      request.transactions.map((tx) => tx.clientTxId),
    );
    expect(accepted).toMatchObject({
      generation: stored?.generation,
      lastSyncId: String(stored?.ack_position),
      results: stored?.operation_ids.map((clientTxId) => ({
        clientTxId,
        success: true,
        syncId: String(stored?.ack_position),
      })),
    });
    await f.accepted([update("projects", "p", { name: "later edit" })]);
    expect(await (await f.send(request)).json()).toEqual(accepted);
    expect((await f.deltas()).actions).toHaveLength(3);
  });

  it("isolates rows, log actions, receipt identities and model groups by tenant", async () => {
    const a = fixture(),
      b = fixture();
    const request = a.request([insert("projects", project("same"))]);
    expect((await a.send(request)).status).toBe(200);
    expect((await b.send(request)).status).toBe(200);
    const other = await b.deltas();
    expect(other.actions).toHaveLength(1);
    expect(other.actions[0]?.groupId).toBe(b.userId);
    expect((await b.bootstrap()).rows).toHaveLength(1);
    expect(
      (
        await b.fetch(
          "deltas?after=0&generation=" + (await a.deltas()).generation,
        )
      ).status,
    ).toBe(409);
  });

  it("rejects unknown fields, tenant writes and primary-key patches", async () => {
    const f = fixture();
    await f.accepted([insert("projects", project("p"))]);
    for (const payload of [
      { tenantKey: "victim" },
      { unknown: true },
      { id: "changed" },
    ]) {
      const response = await f.mutate([update("projects", "p", payload)]);
      expect([400, 422]).toContain(response.status);
    }
    expect(
      (await queryTenant(f.userId, "SELECT id FROM projects")).rows,
    ).toEqual([["p"]]);
  });

  it("does not resurrect a deleted update target and rolls back every sibling", async () => {
    const f = fixture();
    await f.accepted([insert("projects", project("gone"))]);
    await f.accepted([remove("projects", ["gone"])]);
    const response = await f.mutate([
      insert("projects", project("rollback")),
      update("projects", "gone", { name: "stale" }),
    ]);
    expect(response.status).toBe(409);
    expect(
      (await queryTenant(f.userId, "SELECT COUNT(*) FROM projects")).rows,
    ).toEqual([[0]]);
    expect((await f.deltas()).actions).toHaveLength(2);
  });

  it("rejects an existing UUID key without committing earlier siblings", async () => {
    const f = fixture();
    await f.accepted([insert("tasks", task("existing"))]);
    const response = await f.mutate([
      insert("projects", project("rollback")),
      insert("tasks", task("existing")),
    ]);
    expect(response.status).toBe(409);
    expect(
      (await queryTenant(f.userId, "SELECT COUNT(*) FROM projects")).rows,
    ).toEqual([[0]]);
  });

  it("ensures shared natural keys without overwriting existing label state", async () => {
    const a = fixture(),
      b = fixture(a.userId);
    const create = (id: string, color: string): Mutation[] => [
      insert("tasks", task(id)),
      insert(
        "labels",
        SYNC_ENTITY_ROW_SCHEMAS.labels.parse({
          name: "urgent",
          kind: "label",
          color,
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
      insert("task_labels", { taskId: id, labelName: "urgent" }),
    ];
    await a.accepted(create("first", "red"));
    const result = await b.accepted(create("second", "blue"));
    expect(
      (await queryTenant(a.userId, "SELECT color FROM labels")).rows,
    ).toEqual([["red"]]);
    expect((await a.deltas()).actions).toHaveLength(5);
    const duplicate = await b.accepted([create("second", "green")[2]!]);
    expect(duplicate.lastSyncId).toBe(result.lastSyncId);
    const deleted = await a.accepted([
      update("labels", "urgent", { deletedAt: NOW }),
    ]);
    const stale = await b.accepted([create("unused", "green")[1]!]);
    expect(stale.lastSyncId).toBe(deleted.lastSyncId);
    expect(
      (await queryTenant(a.userId, "SELECT color, deleted_at FROM labels"))
        .rows,
    ).toEqual([["red", NOW]]);
  });

  it("treats absent deletes and equal patches as acknowledged no-ops", async () => {
    const f = fixture();
    const created = await f.accepted([insert("projects", project("p"))]);
    const noop = await f.accepted([
      update("projects", "p", { name: "Project" }),
      remove("projects", ["missing"]),
    ]);
    expect(noop.lastSyncId).toBe(created.lastSyncId);
    expect((await f.deltas()).actions).toHaveLength(1);
  });

  it("rolls back PostgreSQL int32 overflow and reports permanent invalid data", async () => {
    const f = fixture();
    await f.accepted([insert("projects", project("p"))]);
    const response = await f.mutate([
      insert("projects", project("rollback")),
      update("projects", "p", { orderNum: 2147483648 }),
    ]);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "invalid_mutation_value",
    });
    expect(
      (await queryTenant(f.userId, "SELECT id, order_num FROM projects")).rows,
    ).toEqual([["p", null]]);
    expect((await f.deltas()).actions).toHaveLength(1);
  });

  it("rejects a small patch whose merged canonical state exceeds the size limit", async () => {
    const f = fixture();
    const before = await f.accepted([
      insert("tasks", task("t", { description: "a".repeat(900_000) })),
    ]);
    const response = await f.mutate([
      update("tasks", "t", { checklist: "b".repeat(700_000) }),
    ]);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "entity_too_large",
    });
    expect(await getEntitySyncHead(tenantStore(f.userId).sql)).toBe(
      Number(before.lastSyncId),
    );
    expect(
      (await queryTenant(f.userId, "SELECT checklist FROM tasks")).rows,
    ).toEqual([[null]]);
  });

  it("rejects invalid text and malformed composite keys before any write", async () => {
    const f = fixture();
    for (const mutation of [
      insert("projects", project("p", { name: "bad\0text" })),
      {
        modelName: "task_labels",
        modelId: "[not-json",
        action: "DELETE" as const,
        payload: {},
      },
    ])
      expect([400, 422]).toContain((await f.mutate([mutation])).status);
    expect((await f.deltas()).actions).toHaveLength(0);
  });

  it("preserves receipts after log GC and rejects cursors behind the durable floor", async () => {
    const f = fixture(),
      store = tenantStore(f.userId);
    const request = f.request([insert("projects", project("p"))]);
    const receipt = await (
      await f.send(request)
    ).json<{ lastSyncId: string; generation: string }>();
    await f.accepted([update("projects", "p", { name: "after" })]);
    await store.transaction(async () => {
      await store.sql.exec(
        "UPDATE sync_entity_changes SET recorded_at = $1",
        "2020-01-01T00:00:00.000Z",
      );
      await pruneSyncHistory(store.sql, {
        now: new Date("2026-09-08T00:00:00Z"),
      });
    });
    expect(await readSyncHistoryPrunedThrough(store.sql)).toBe(
      Number(receipt.lastSyncId),
    );
    expect(
      (await f.fetch("deltas?after=0&generation=" + receipt.generation)).status,
    ).toBe(409);
    const replay = await f.send(request);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(receipt);
    expect(
      (await queryTenant(f.userId, "SELECT name FROM projects")).rows,
    ).toEqual([["after"]]);
    expect((await f.bootstrap()).rows[0]).toMatchObject({ name: "after" });
  });
});
