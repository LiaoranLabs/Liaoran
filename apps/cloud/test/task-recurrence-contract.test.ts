import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, runEntityWrite } from "../src/lib/user-db";
import { updateTask } from "../src/services/task";

describe("task recurrence contract", () => {
  it("advances recurrence from the scheduled due date when marked done late", async () => {
    const userId = crypto.randomUUID();
    const taskId = crypto.randomUUID();
    const userData = getUserDataManager(env);
    await provisionUser(env.liaoran_control, userData, {
      userId,
      email: `${userId}@test.local`,
      name: `Test ${userId.slice(0, 8)}`,
    });
    const db = await getUserDb(userId, userData);

    await runEntityWrite(db, {
      entity: "tasks",
      statement: db
        .insert(schema.tasks)
        .values({
          id: taskId,
          title: "Weekly review",
          status: "next",
          dueDate: "2026-05-10T23:59:59.999Z",
          recurrence: JSON.stringify({ rule: "weekly", strategy: "fluid" }),
        })
        .returning({ id: schema.tasks.id }),
    });

    const updated = await updateTask(db, taskId, { status: "done" });

    expect(updated?.status).toBe("next");
    expect(new Date(updated?.dueDate as string).toISOString()).toBe(
      "2026-05-17T23:59:59.999Z",
    );
    expect(updated?.completedAt).toBeNull();
  });

  it("clears recurrence when dueDate is cleared", async () => {
    const userId = crypto.randomUUID();
    const taskId = crypto.randomUUID();
    const userData = getUserDataManager(env);
    await provisionUser(env.liaoran_control, userData, {
      userId,
      email: `${userId}@test.local`,
      name: `Test ${userId.slice(0, 8)}`,
    });
    const db = await getUserDb(userId, userData);

    await runEntityWrite(db, {
      entity: "tasks",
      statement: db
        .insert(schema.tasks)
        .values({
          id: taskId,
          title: "Review plan",
          status: "next",
          dueDate: "2026-05-10T23:59:59.999Z",
          recurrence: JSON.stringify({ rule: "weekly", strategy: "fluid" }),
        })
        .returning({ id: schema.tasks.id }),
    });

    const updated = await updateTask(db, taskId, { dueDate: null });

    expect(updated?.dueDate).toBeNull();
    expect(updated?.recurrence).toBeNull();

    const [row] = await db
      .select({ recurrence: schema.tasks.recurrence })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId))
      .limit(1);
    expect(row?.recurrence).toBeNull();
  });
});
