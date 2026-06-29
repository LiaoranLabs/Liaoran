import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import {
  createTaskReminderNotification,
  listNotifications,
} from "../src/services/notification";
import * as taskService from "../src/services/task";

async function createUserDb() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager({ ...env, IS_DEV: "1" });
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Reminder User",
  });
  const db = await getUserDb(userId, userData);
  return { db, userId };
}

describe("task reminder notifications", () => {
  it("creates a visible notification once per source/task/time", async () => {
    const { db } = await createUserDb();
    const task = await taskService.createTask(db, {
      title: "Pay rent",
      dueDate: new Date("2026-06-02T09:00:00.000Z"),
    });

    const first = await createTaskReminderNotification(db, {
      taskId: task.id,
      title: task.title,
      source: "dueDate",
      triggerAt: "2026-06-02T09:00:00.000Z",
    });
    const second = await createTaskReminderNotification(db, {
      taskId: task.id,
      title: task.title,
      source: "dueDate",
      triggerAt: "2026-06-02T09:00:00.000Z",
    });

    expect(second.id).toBe(first.id);
    const rows = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe("task_reminder");
    expect(rows[0]?.taskId).toBe(task.id);
    expect(rows[0]?.entityId).toBe(
      `task_reminder:dueDate:${task.id}:2026-06-02T09:00:00.000Z`,
    );
    expect(rows[0]?.payload).toEqual({
      title: "Pay rent",
      source: "dueDate",
      triggerAt: "2026-06-02T09:00:00.000Z",
    });
  });

  it("collapses concurrent duplicate reminder creates to one row", async () => {
    const { db } = await createUserDb();
    const task = await taskService.createTask(db, {
      title: "Review lease",
      reviewAt: new Date("2026-06-03T17:00:00.000Z"),
    });

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        createTaskReminderNotification(db, {
          taskId: task.id,
          title: task.title,
          source: "reviewAt",
          triggerAt: "2026-06-03T17:00:00.000Z",
        }),
      ),
    );

    expect(new Set(results.map((row) => row.id)).size).toBe(1);
    const rows = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.entityId).toBe(
      `task_reminder:reviewAt:${task.id}:2026-06-03T17:00:00.000Z`,
    );
  });
});
