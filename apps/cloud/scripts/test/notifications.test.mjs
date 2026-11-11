import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { migratePostgres } from "../lib/postgres-migrations.mjs";
import { createTestDatabase } from "../lib/postgres-test-database.mjs";
import {
  createNotification,
  createTaskReminderNotification,
  dismiss,
  dismissAll,
  listNotifications,
} from "../../src/services/notification.ts";

describe("notification consumption", () => {
  let database;
  let client;
  let db;

  before(async () => {
    database = await createTestDatabase();
    await migratePostgres({ connectionString: database.connectionString });
    client = new pg.Client({ connectionString: database.connectionString });
    db = drizzle(client);
    await client.connect();
  });

  after(async () => {
    await client?.end();
    await database?.drop();
  });

  beforeEach(async () => {
    await client.query("BEGIN; SET LOCAL ROLE liaoran_app");
    await client.query("SELECT set_config('app.tenant_key', $1, true)", ["owner"]);
  });

  afterEach(() => client.query("ROLLBACK"));

  it("hides an opened notification while retaining its database record", async () => {
    const opened = await createNotification(db, { kind: "mention" });
    const unread = await createNotification(db, { kind: "task_assigned" });

    await dismiss(db, opened.id);
    await dismiss(db, opened.id);

    assert.deepEqual((await listNotifications(db)).map((row) => row.id), [unread.id]);
    const { rows } = await client.query("SELECT id, dismissed_at FROM notifications");
    assert.equal(rows.length, 2);
    assert.ok(rows.find((row) => row.id === opened.id)?.dismissed_at);
    assert.equal(rows.find((row) => row.id === unread.id)?.dismissed_at, null);
  });

  it("hides all own active notifications and preserves dismissed records and other tenants", async () => {
    await createNotification(db, { kind: "mention" });
    const dismissedId = randomUUID();
    const dismissedAt = "2026-11-11T00:00:00Z";
    await client.query(
      "INSERT INTO notifications (id, kind, dismissed_at) VALUES ($1, 'mention', $2)",
      [dismissedId, dismissedAt],
    );
    await client.query("SELECT set_config('app.tenant_key', $1, true)", ["other"]);
    const other = await createNotification(db, { kind: "mention" });
    await client.query("SELECT set_config('app.tenant_key', $1, true)", ["owner"]);

    await dismiss(db, other.id);
    await dismissAll(db);

    assert.deepEqual(await listNotifications(db), []);
    const { rows } = await client.query("SELECT id, dismissed_at FROM notifications");
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.dismissed_at !== null));
    assert.equal(rows.find((row) => row.id === dismissedId)?.dismissed_at, dismissedAt);
    await client.query("SELECT set_config('app.tenant_key', $1, true)", ["other"]);
    assert.deepEqual((await listNotifications(db)).map((row) => row.id), [other.id]);
  });

  it("keeps a dismissed reminder hidden until the next occurrence revives it", async () => {
    const params = {
      taskId: randomUUID(),
      title: "Daily review",
      source: "dueDate",
      triggerAt: "2026-11-11T01:00:00Z",
    };
    const first = await createTaskReminderNotification(db, params);
    await dismiss(db, first.id);

    const replay = await createTaskReminderNotification(db, params);
    assert.equal(replay.id, first.id);
    assert.ok(replay.dismissedAt);
    assert.deepEqual(await listNotifications(db), []);

    const next = await createTaskReminderNotification(db, {
      ...params,
      triggerAt: "2026-11-12T01:00:00Z",
    });

    assert.equal(next.id, first.id);
    assert.equal(next.dismissedAt, null);
    assert.equal(next.payload.triggerAt, "2026-11-12T01:00:00Z");
    assert.deepEqual((await listNotifications(db)).map((row) => row.id), [next.id]);
  });
});
