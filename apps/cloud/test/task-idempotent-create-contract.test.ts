import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { queryTenant } from "./postgres-helpers";

import * as schema from "../src/db/schema/tenant";

import { getTenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { createTask, deleteTask, updateTask } from "../src/services/task";

async function provisionedDb() {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return getTenantDb(userId, userData);
}

// The offline sync engine depends on these server contracts:
//  - replaying a queued create (same client-supplied id) after a
//    network retry must not duplicate the task, and
//  - a deleted task is a tombstone that keeps its id, so a pending sync
//    resurrect path must re-create under a FRESH id.
// If either changes, pending SQL op retry/resurrect paths break.
describe("task idempotent create contract", () => {
  it("returns the existing row when the same client id is POSTed twice", async () => {
    const db = await provisionedDb();
    const taskId = crypto.randomUUID();

    const first = await createTask(db, {
      id: taskId,
      title: "Created offline",
    });
    const second = await createTask(db, {
      id: taskId,
      title: "Replayed by pending sync",
    });

    expect(first?.id).toBe(taskId);
    expect(second?.id).toBe(taskId);
    // The retry returns the row already on disk — it must not clobber it.
    expect(second?.title).toBe("Created offline");
    const rows = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId));
    expect(rows).toHaveLength(1);
  });

  it("tombstones deleted tasks under their id, so resurrect needs a fresh one", async () => {
    const db = await provisionedDb();
    const taskId = crypto.randomUUID();

    await createTask(db, { id: taskId, title: "Original" });
    // Two-phase delete: first call archives, second sets deletedAt.
    await deleteTask(db, taskId);
    await deleteTask(db, taskId);
    const afterDelete = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId));
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].deletedAt).not.toBeNull();

    // The tombstone still owns the id: a same-id re-create violates the
    // UNIQUE constraint and the idempotency catch finds no live row to
    // return — this is exactly why the offline drainer resurrects with
    // a freshly generated id.
    await expect(
      createTask(db, { id: taskId, title: "Edited offline" }),
    ).rejects.toThrow(/UNIQUE constraint/i);

    const freshId = crypto.randomUUID();
    const resurrected = await createTask(db, {
      id: freshId,
      title: "Edited offline",
    });
    expect(resurrected?.id).toBe(freshId);
    expect(resurrected?.title).toBe("Edited offline");
  });

  it("publishes a task and its context labels as one transaction footprint", async () => {
    const userId = crypto.randomUUID();
    const userData = env;
    await provisionUser(userData, {
      userId,
      email: `${userId}@test.local`,
      name: `Test ${userId.slice(0, 8)}`,
    });
    const db = await getTenantDb(userId, userData);
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const taskId = crypto.randomUUID();

    await createTask(db, {
      id: taskId,
      title: "Atomic contexts",
      contexts: ["@home", "@work"],
    });
    const created = await queryTenant(
      userId,
      "SELECT COUNT(*), COUNT(DISTINCT recorded_at), MAX(seq) FROM sync_ops",
    );
    expect(created.rows).toEqual([[5, 1, expect.any(Number)]]);
    const baseline = created.rows[0]?.[2];

    await updateTask(db, taskId, {
      title: "Atomic contexts updated",
      contexts: ["@work", "@phone"],
    });
    const updated = await queryTenant(
      userId,
      `SELECT COUNT(*), COUNT(DISTINCT recorded_at)
       FROM sync_ops WHERE seq > $1`,
      [baseline],
    );
    // Task, @phone label, @phone link, @home link tombstone. The kept
    // @work rows are byte-identical and publish nothing.
    expect(updated.rows).toEqual([[4, 1]]);
  });
});
