import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createGlobalDb } from "../src/db";
import * as globalSchema from "../src/db/schema/global";

import { getTenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { createTask } from "../src/services/task";

async function provisionUserId(): Promise<string> {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `DO ${userId.slice(0, 8)}`,
  });
  return userId;
}

describe("user DO scheduler management", () => {
  it("reports schedules without database statistics or changing the alarm", async () => {
    const userId = await provisionUserId();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const db = await getTenantDb(userId, env);
    const task = await createTask(db, {
      title: "Keep this reminder",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    const before = await (
      await stub.fetch("http://user-data/reminders/_test-list")
    ).json<{ alarm: string; reminders: unknown[] }>();

    const status = await stub.getSchedulerState(userId);
    expect(status).toMatchObject({
      alarmAt: before.alarm,
      events: expect.arrayContaining([
        expect.objectContaining({
          targetId: task.id,
          category: "task",
          kind: "task_reminder",
        }),
      ]),
      error: null,
    });
    for (const key of [
      "database",
      "tables",
      "migrations",
      "rowCounts",
      "syncHeadSeq",
    ]) {
      expect(status).not.toHaveProperty(key);
    }
    const after = await (
      await stub.fetch("http://user-data/reminders/_test-list")
    ).json();
    expect(after).toEqual(before);
  });

  it("does not expose the removed aggregate debug endpoint", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const response = await stub.fetch("http://user-data/debug/status");
    expect(response.status).toBe(404);
  });

  it("persists do_id during provisioning", async () => {
    const userId = await provisionUserId();
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const expectedDoId = env.UserData.idFromName(userId).toString();

    const [provisioned] = await db
      .select({ doId: globalSchema.user.doId })
      .from(globalSchema.user)
      .where(eq(globalSchema.user.id, userId));
    expect(provisioned?.doId).toBe(expectedDoId);
  });
});
