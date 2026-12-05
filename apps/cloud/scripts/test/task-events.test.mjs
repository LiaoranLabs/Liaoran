import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, after, describe, it, test } from "node:test";
import pg from "pg";
import { migratePostgres } from "../lib/postgres-migrations.mjs";
import { createTestDatabase } from "../lib/postgres-test-database.mjs";
import {
  TaskEventQueue,
  readTaskEventChanges,
} from "../../src/scheduling/task-events.ts";

function memoryStorage() {
  const rows = new Map();
  const storage = {
    async get(key) {
      return structuredClone(rows.get(key));
    },
    async put(key, value) {
      rows.set(key, structuredClone(value));
    },
    async delete(key) {
      for (const item of Array.isArray(key) ? key : [key]) rows.delete(item);
    },
    async list({ prefix }) {
      return new Map(
        [...rows]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, value]) => [key, structuredClone(value)]),
      );
    },
    async transaction(run) {
      return run(storage);
    },
  };
  return storage;
}

const now = new Date("2026-11-11T00:00:00Z");
const target = {
  id: "control",
  title: "Triage tasks",
  assigneeId: "agent",
  status: "next",
  trigger: { event: "task.created", enabled: true },
};
const change = (
  position,
  taskId = `task-${position}`,
  event = "task.created",
) => ({ position, taskId, event });

test("task event queue coalesces matching events and does not replay acknowledged batches", async () => {
  const storage = memoryStorage();
  const queue = new TaskEventQueue(storage);
  await queue.enqueue(
    "generation",
    4,
    [
      change(1),
      change(2),
      change(3, target.id),
      change(4, "edited", "task.updated"),
    ],
    [target],
    now,
  );
  const [entry] = await queue.list();
  assert.deepEqual(Object.keys(entry.sourcePositions), ["task-1", "task-2"]);
  assert.equal(entry.count, 2);
  await queue.settle(entry);

  const restored = new TaskEventQueue(storage);
  await restored.enqueue(
    "generation",
    4,
    [change(1), change(2)],
    [target],
    now,
  );
  assert.equal(await restored.cursor("generation"), 4);
  assert.deepEqual(await restored.list(), []);
});

test("settling an older dispatch preserves events that arrived while it was starting", async () => {
  const queue = new TaskEventQueue(memoryStorage());
  await queue.enqueue("generation", 1, [change(1)], [target], now);
  const [claimed] = await queue.claimDue(now);
  await queue.enqueue("generation", 2, [change(2)], [target], now);
  await queue.settle(claimed);

  assert.equal((await queue.list())[0].position, 2);
  assert.deepEqual(await queue.claimDue(now), []);
  const [retry] = await queue.claimDue(new Date(now.getTime() + 60_000));
  assert.deepEqual(Object.keys(retry.sourcePositions), ["task-2"]);
  assert.equal(retry.count, 1);
  await queue.settle(retry);
  assert.deepEqual(await queue.list(), []);
});

test("retry times survive new events and a history reset drops stale pending work", async () => {
  const queue = new TaskEventQueue(memoryStorage());
  await queue.enqueue("generation", 1, [change(1)], [target], now);
  const [entry] = await queue.claimDue(now);
  const retryAt = new Date(now.getTime() + 86_400_000);
  await queue.settle(entry, retryAt);
  await queue.enqueue("generation", 2, [change(2)], [target], now);
  assert.equal((await queue.list())[0].readyAt, retryAt.toISOString());
  await queue.enqueue("new-generation", 0, [], [], now);
  assert.deepEqual(await queue.list(), []);
  assert.equal(await queue.cursor("new-generation"), 0);
});

describe("task event log reader", () => {
  let database;
  let client;

  before(async () => {
    database = await createTestDatabase();
    await migratePostgres({ connectionString: database.connectionString });
    client = new pg.Client({ connectionString: database.connectionString });
    await client.connect();
    await client.query("BEGIN; SET LOCAL ROLE liaoran_app");
    await client.query("SELECT set_config('app.tenant_key', 'owner', true)");
  });
  after(async () => {
    await client?.query("ROLLBACK").catch(() => undefined);
    await client?.end();
    await database?.drop();
  });

  it("selects human task changes in scope and skips creations already assigned to an agent", async () => {
    const insert = async (
      id,
      kind,
      { actor = "client", document = {}, entity = "tasks" } = {},
    ) => {
      const result = await client.query(
        "INSERT INTO sync_entity_changes (entity, record_id, change_kind, document, source_client_id, mutation_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING position",
        [entity, id, kind, document, actor, actor ? randomUUID() : null],
      );
      return Number(result.rows[0].position);
    };
    await client.query(
      "INSERT INTO agents (id, name, bot_config) VALUES ('agent', 'Automation', '{}'), ('contact', 'Contact', NULL)",
    );
    const start = await insert("before", "insert");
    const first = await insert("new-task", "insert");
    await insert("agent-owned", "insert", { document: { assigneeId: "agent" } });
    const member = await insert("member-owned", "insert", { document: { assigneeId: "member" } });
    const contact = await insert("contact-owned", "insert", { document: { assigneeId: "contact" } });
    await insert("agent-write", "update", { actor: null });
    await insert("removed", "delete");
    await insert("soft-deleted", "update", {
      document: { deletedAt: now.toISOString() },
    });
    await insert("comment", "insert", { entity: "comments" });
    await client.query("SELECT set_config('app.tenant_key', 'other', true)");
    await client.query(
      "INSERT INTO agents (id, name, bot_config) VALUES ('member', 'Other automation', '{}')",
    );
    await insert("other-tenant", "insert");
    await client.query("SELECT set_config('app.tenant_key', 'owner', true)");
    const agentEdit = await insert("agent-owned", "update", { document: { assigneeId: "agent" } });
    const last = await insert("edited-task", "update");
    await insert("after", "insert");
    const sql = {
      async exec(query, ...params) {
        return (await client.query(query, params)).rows.map((row) => ({
          ...row,
          position: Number(row.position),
        }));
      },
    };
    assert.deepEqual(await readTaskEventChanges(sql, start, last), [
      { position: first, taskId: "new-task", event: "task.created" },
      { position: member, taskId: "member-owned", event: "task.created" },
      { position: contact, taskId: "contact-owned", event: "task.created" },
      { position: agentEdit, taskId: "agent-owned", event: "task.updated" },
      { position: last, taskId: "edited-task", event: "task.updated" },
    ]);
  });
});
