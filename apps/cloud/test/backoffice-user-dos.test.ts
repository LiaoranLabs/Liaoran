import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "../src/lib/control-db";
import { describe, expect, it } from "vitest";
import * as control from "../src/db/control/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import { createTask } from "../src/services/task";

async function provisionUserId(): Promise<string> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.HYPERDRIVE, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `DO ${userId.slice(0, 8)}`,
  });
  return userId;
}

describe("user DO debug tool", () => {
  it("reports schedules without database statistics or changing the alarm", async () => {
    const userId = await provisionUserId();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const db = await getUserDb(userId, getUserDataManager(env));
    const task = await createTask(db, {
      title: "Keep this reminder",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    const before = await (
      await stub.fetch("http://user-data/reminders/_test-list")
    ).json<{ alarm: string; reminders: unknown[] }>();

    const res = await stub.fetch("http://user-data/debug/status");
    expect(res.status).toBe(200);
    const status = await res.json<Record<string, unknown>>();
    expect(status).toMatchObject({
      ok: true,
      reminderAlarm: before.alarm,
      reminders: expect.arrayContaining([
        expect.objectContaining({ taskId: task.id }),
      ]),
      pushReceipts: [],
      agentAlarms: [],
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

  it("persists do_id during provisioning", async () => {
    const userId = await provisionUserId();
    const db = drizzle(env.HYPERDRIVE, { schema: control });
    const expectedDoId = env.UserData.idFromName(userId).toString();

    const [provisioned] = await db
      .select({ doId: control.user.doId })
      .from(control.user)
      .where(eq(control.user.id, userId));
    expect(provisioned?.doId).toBe(expectedDoId);
  });
});
