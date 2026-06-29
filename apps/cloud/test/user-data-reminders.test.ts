import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import userOpLogSource from "../src/user-data.ts?raw";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import { listNotifications } from "../src/services/notification";
import * as taskService from "../src/services/task";

async function createUser() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager({ ...env, IS_DEV: "1" });
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Reminder OpLog User",
  });
  const db = await getUserDb(userId, userData);
  const stub = env.UserData.get(env.UserData.idFromName(userId));
  return { db, stub, userId };
}

async function postJson(
  stub: DurableObjectStub,
  path: string,
  body: Record<string, unknown>,
) {
  const response = await stub.fetch(`https://user-data.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  return response.json();
}

async function getJson(stub: DurableObjectStub, path: string) {
  const response = await stub.fetch(`https://user-data.test${path}`);
  expect(response.status).toBe(200);
  return response.json();
}

async function connectOpLog(stub: DurableObjectStub): Promise<WebSocket> {
  const response = await stub.fetch("https://user-data.test/connect", {
    headers: { upgrade: "websocket" },
  });
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  expect(ws).not.toBeNull();
  ws!.accept();
  return ws!;
}

function nextMessage(ws: WebSocket): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Timed out waiting for WebSocket message")),
      1000,
    );
    ws.addEventListener("message", (event) => {
      clearTimeout(timeout);
      resolve(JSON.parse(event.data as string));
    }, { once: true });
  });
}

describe("UserData task reminders", () => {
  it("keeps push fanout after durable notification creation, cleanup, and rearm", async () => {
    const createNotificationIndex = userOpLogSource.indexOf(
      "createTaskReminderNotification",
    );
    const deleteReminderIndex = userOpLogSource.indexOf(
      "this.ctx.storage.delete(reminderKey(reminder.source, reminder.taskId))",
      createNotificationIndex,
    );
    const firedIndex = userOpLogSource.indexOf("fired++", deleteReminderIndex);
    const rearmIndex = userOpLogSource.indexOf(
      "const state = await this.rearmAlarm();",
      firedIndex,
    );
    const waitUntilIndex = userOpLogSource.indexOf(
      "this.ctx.waitUntil(",
      rearmIndex,
    );
    const pushFanoutIndex = userOpLogSource.indexOf(
      "sendTaskReminderPushNotifications(db, notification)",
    );

    expect(userOpLogSource).toContain("sendTaskReminderPushNotifications");
    expect(userOpLogSource).not.toContain("notification.created");
    expect(pushFanoutIndex).toBeGreaterThan(createNotificationIndex);
    expect(pushFanoutIndex).toBeGreaterThan(deleteReminderIndex);
    expect(pushFanoutIndex).toBeGreaterThan(firedIndex);
    expect(waitUntilIndex).toBeGreaterThan(rearmIndex);
    expect(pushFanoutIndex).toBeGreaterThan(waitUntilIndex);
    expect(userOpLogSource).toContain("task reminder push fanout failed");
  });

  it("persists Expo receipt checks and rearms the shared alarm", async () => {
    expect(userOpLogSource).toContain(
      'checkTaskReminderPushReceipts',
    );
    expect(userOpLogSource).toContain('const PUSH_RECEIPT_PREFIX = "pushReceipt:"');
    expect(userOpLogSource).toContain("storePushReceiptChecks(receipts)");
    expect(userOpLogSource).toContain("schedulePushReceiptProcessing(db, receipts)");
    expect(userOpLogSource).not.toContain(
      "await this.processDuePushReceipts(db, now)",
    );

    const sendIndex = userOpLogSource.indexOf(
      "sendTaskReminderPushNotifications(db, notification)",
    );
    const storeIndex = userOpLogSource.indexOf(
      "storePushReceiptChecks(receipts)",
      sendIndex,
    );
    const rearmIndex = userOpLogSource.indexOf("await this.rearmAlarm()", storeIndex);
    const receiptCheckIndex = userOpLogSource.indexOf(
      "checkTaskReminderPushReceipts(db, receipts)",
    );
    const receiptWaitUntilIndex = userOpLogSource.lastIndexOf(
      "this.ctx.waitUntil(",
      receiptCheckIndex,
    );

    expect(storeIndex).toBeGreaterThan(sendIndex);
    expect(rearmIndex).toBeGreaterThan(storeIndex);
    expect(receiptWaitUntilIndex).toBeGreaterThan(-1);
    expect(receiptWaitUntilIndex).toBeLessThan(receiptCheckIndex);
  });

  it("stores an eligible reminder and arms alarm", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Pay rent",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      reviewAt: new Date("2035-06-02T08:30:00.000Z"),
    });

    const result = await postJson(stub, "/reminders/reconcile-task", {
      userId,
      task,
      now: "2035-06-02T08:00:00.000Z",
    });

    expect(result).toEqual({
      ok: true,
      reminders: [
        {
          taskId: task.id,
          title: "Pay rent",
          source: "reviewAt",
          triggerAt: "2035-06-02T08:30:00.000Z",
        },
        {
          taskId: task.id,
          title: "Pay rent",
          source: "dueDate",
          triggerAt: "2035-06-02T09:00:00.000Z",
        },
      ],
      alarm: "2035-06-02T08:30:00.000Z",
    });

    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: result.reminders,
      alarm: "2035-06-02T08:30:00.000Z",
    });
  });

  it("fires due reminder after rechecking task state", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Submit report",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    await postJson(stub, "/reminders/reconcile-task", {
      userId,
      task,
      now: "2035-06-02T08:00:00.000Z",
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toEqual({
      ok: true,
      fired: 1,
      skipped: 0,
      alarm: null,
    });

    const notifications = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.kind).toBe("task_reminder");
    expect(notifications[0]?.taskId).toBe(task.id);
    expect(notifications[0]?.entityId).toBe(
      `task_reminder:dueDate:${task.id}:2035-06-02T09:00:00.000Z`,
    );
  });

  it("broadcasts sync.changed when a due reminder writes a notification", async () => {
    const { db, stub, userId } = await createUser();
    const ws = await connectOpLog(stub);
    const task = await taskService.createTask(db, {
      title: "Submit invoices",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    await postJson(stub, "/reminders/reconcile-task", {
      userId,
      task,
      now: "2035-06-02T08:00:00.000Z",
    });

    const messagePromise = nextMessage(ws);
    await postJson(stub, "/reminders/_test-fire", {
      now: "2035-06-02T09:01:00.000Z",
    });

    await expect(messagePromise).resolves.toMatchObject({
      type: "sync.changed",
      opCount: 1,
    });
    ws.close();
  });

  it("skips stale reminder when task completed before alarm fire", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "File taxes",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    await postJson(stub, "/reminders/reconcile-task", {
      userId,
      task,
      now: "2035-06-02T08:00:00.000Z",
    });
    await taskService.updateTask(db, task.id, { status: "done" });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toEqual({
      ok: true,
      fired: 0,
      skipped: 1,
      alarm: null,
    });

    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(0);
  });
});
