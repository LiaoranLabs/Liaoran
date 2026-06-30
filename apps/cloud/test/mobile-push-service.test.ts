import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import { createNotification } from "../src/services/notification";
import {
  buildTaskReminderPushMessage,
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
} from "../src/services/mobile-push";
import {
  listActiveDevicePushTokens,
  registerDevicePushToken,
} from "../src/services/push-token";
import * as taskService from "../src/services/task";

async function createUserDb() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager({ ...env, IS_DEV: "1" });
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Mobile Push User",
  });
  const db = await getUserDb(userId, userData);
  return { db, userId };
}

describe("mobile push service", () => {
  it("builds task reminder push text and exact hidden navigation data", async () => {
    const { db } = await createUserDb();
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "Pay rent",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
        task: {
          id: task.id,
          title: "Pay rent",
          description: "Do not include full task JSON in push data",
        },
      },
    });

    const message = buildTaskReminderPushMessage(
      "ExponentPushToken[token-a]",
      notification,
    );

    expect(message).toEqual({
      to: "ExponentPushToken[token-a]",
      title: "任务提醒",
      body: "Pay rent · 到时间了",
      sound: "default",
      data: {
        type: "task_reminder",
        taskId: task.id,
        notificationId: notification.id,
        url: `/tasks/${task.id}`,
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });
    expect(Object.keys(message?.data ?? {}).sort()).toEqual([
      "notificationId",
      "source",
      "taskId",
      "triggerAt",
      "type",
      "url",
    ]);
  });

  it("uses reminder copy and truncates long task titles before body construction", async () => {
    const { db } = await createUserDb();
    const task = await taskService.createTask(db, { title: "Review lease" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "A".repeat(200),
        source: "dueDate",
        triggerAt: "2026-06-03T17:00:00.000Z",
      },
    });

    const message = buildTaskReminderPushMessage(
      "ExponentPushToken[token-b]",
      notification,
    );

    expect(message?.title).toBe("任务提醒");
    expect(message?.body).toBe(`${"A".repeat(80)}... · 到时间了`);
  });

  it("truncates task titles without splitting emoji surrogate pairs", async () => {
    const { db } = await createUserDb();
    const task = await taskService.createTask(db, { title: "Emoji boundary" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: `${"A".repeat(79)}😀Z`,
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });

    const message = buildTaskReminderPushMessage(
      "ExponentPushToken[token-a]",
      notification,
    );

    expect(message?.body.codePointAt(79)).toBe("😀".codePointAt(0));
    expect(message?.body.slice(81)).toBe("... · 到时间了");
  });

  it("returns null for non-task reminder notifications or missing task payload", async () => {
    const { db } = await createUserDb();
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const other = await createNotification(db, {
      kind: "mention",
      taskId: task.id,
      payload: { title: "Mentioned you" },
    });
    const missingTaskId = await createNotification(db, {
      kind: "task_reminder",
      payload: {
        title: "Pay rent",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });

    expect(buildTaskReminderPushMessage("ExponentPushToken[token-a]", other)).toBe(
      null,
    );
    expect(
      buildTaskReminderPushMessage("ExponentPushToken[token-a]", missingTaskId),
    ).toBe(null);
  });

  it("sends one Expo message per active token with standard JSON headers", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-b]",
      platform: "android",
    });
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "Pay rent",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });
    const fetchMock = vi.fn(async () =>
      Response.json({
        data: [
          { status: "ok", id: "ticket-a" },
          { status: "ok", id: "ticket-b" },
        ],
      }),
    );

    const receipts = await sendTaskReminderPushNotifications(db, notification, {
      fetch: fetchMock,
      receiptCheckAfter: new Date("2026-06-02T09:15:00.000Z"),
    });

    expect(receipts).toEqual([
      {
        receiptId: "ticket-a",
        token: "ExponentPushToken[token-b]",
        checkAfterAt: "2026-06-02T09:15:00.000Z",
      },
      {
        receiptId: "ticket-b",
        token: "ExponentPushToken[token-a]",
        checkAfterAt: "2026-06-02T09:15:00.000Z",
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://exp.host/--/api/v2/push/send");
    expect(init).toMatchObject({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
    });
    const body = JSON.parse(String(init?.body));
    expect(body).toHaveLength(2);
    expect(body.map((message: { to: string }) => message.to)).toEqual([
      "ExponentPushToken[token-b]",
      "ExponentPushToken[token-a]",
    ]);
  });

  it("does not call Expo for non-task reminders or invalid task reminder payloads", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const invalidNotifications = [
      await createNotification(db, {
        kind: "mention",
        taskId: task.id,
        payload: { title: "Mentioned you" },
      }),
      await createNotification(db, {
        kind: "task_reminder",
        taskId: task.id,
        payload: {
          source: "dueDate",
          triggerAt: "2026-06-02T09:00:00.000Z",
        },
      }),
      await createNotification(db, {
        kind: "task_reminder",
        taskId: task.id,
        payload: {
          title: "Pay rent",
          triggerAt: "2026-06-02T09:00:00.000Z",
        },
      }),
      await createNotification(db, {
        kind: "task_reminder",
        taskId: task.id,
        payload: {
          title: "Pay rent",
          source: "dueDate",
        },
      }),
    ];
    const fetchMock = vi.fn();

    for (const notification of invalidNotifications) {
      await sendTaskReminderPushNotifications(db, notification, {
        fetch: fetchMock,
      });
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("revokes active tokens rejected by Expo as DeviceNotRegistered", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-b]",
      platform: "android",
    });
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "Pay rent",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });

    await sendTaskReminderPushNotifications(db, notification, {
      fetch: vi.fn(async () =>
        Response.json({
          data: [
            {
              status: "error",
              message: "The device cannot receive push notifications anymore",
              details: { error: "DeviceNotRegistered" },
            },
            { status: "ok", id: "ticket-b" },
          ],
        }),
      ),
    });

    expect((await listActiveDevicePushTokens(db)).map((row) => row.token)).toEqual([
      "ExponentPushToken[token-a]",
    ]);
  });

  it("revokes active tokens rejected later by Expo push receipts", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-b]",
      platform: "android",
    });
    const fetchMock = vi.fn(async () =>
      Response.json({
        data: {
          "receipt-a": {
            status: "error",
            details: { error: "DeviceNotRegistered" },
          },
          "receipt-b": { status: "ok" },
        },
      }),
    );

    await expect(
      checkTaskReminderPushReceipts(
        db,
        [
          {
            receiptId: "receipt-a",
            token: "ExponentPushToken[token-a]",
            checkAfterAt: "2026-06-02T09:15:00.000Z",
          },
          {
            receiptId: "receipt-b",
            token: "ExponentPushToken[token-b]",
            checkAfterAt: "2026-06-02T09:15:00.000Z",
          },
        ],
        { fetch: fetchMock },
      ),
    ).resolves.toEqual(["receipt-a", "receipt-b"]);

    expect(fetchMock).toHaveBeenCalledWith(
      "https://exp.host/--/api/v2/push/getReceipts",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ ids: ["receipt-a", "receipt-b"] }),
      }),
    );
    expect((await listActiveDevicePushTokens(db)).map((row) => row.token)).toEqual([
      "ExponentPushToken[token-b]",
    ]);
  });

  it("revokes a token when Expo returns a single DeviceNotRegistered ticket", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "Pay rent",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });

    await sendTaskReminderPushNotifications(db, notification, {
      fetch: vi.fn(async () =>
        Response.json({
          data: {
            status: "error",
            message: "The device cannot receive push notifications anymore",
            details: { error: "DeviceNotRegistered" },
          },
        }),
      ),
    });

    expect(await listActiveDevicePushTokens(db)).toEqual([]);
  });

  it("logs non-ok provider responses without throwing", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "Pay rent",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });
    const logger = { warn: vi.fn(), error: vi.fn() };

    await expect(
      sendTaskReminderPushNotifications(db, notification, {
        fetch: vi.fn(async () => new Response("bad gateway", { status: 502 })),
        logger,
      }),
    ).resolves.toEqual([]);

    expect(logger.warn).toHaveBeenCalledWith(
      "mobile-push",
      "Expo push provider returned an error response",
      { status: 502 },
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs and swallows provider failures without throwing", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    const task = await taskService.createTask(db, { title: "Pay rent" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "Pay rent",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });
    const error = new Error("Expo is unavailable");
    const logger = { warn: vi.fn(), error: vi.fn() };

    await expect(
      sendTaskReminderPushNotifications(db, notification, {
        fetch: vi.fn(async () => {
          throw error;
        }),
        logger,
      }),
    ).resolves.toEqual([]);

    expect(logger.error).toHaveBeenCalledWith(
      "mobile-push",
      "Expo push provider failed",
      error,
    );
  });
});
