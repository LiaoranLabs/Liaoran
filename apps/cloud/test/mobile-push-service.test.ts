import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

import { getTenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import {
  buildTaskReminderPushMessage,
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
} from "../src/services/mobile-push";
import { createNotification } from "../src/services/notification";
import {
  listActiveDevicePushTokens,
  registerDevicePushToken,
} from "../src/services/push-token";
import * as taskService from "../src/services/task";

async function createTenantDbFixture() {
  const userId = crypto.randomUUID();
  const userData = { ...env, IS_DEV: "1" };
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Mobile Push User",
  });
  const db = await getTenantDb(userId, userData);
  return { db, userId };
}

type UserContext = Awaited<ReturnType<typeof createTenantDbFixture>>;
type RegisterParams = Parameters<typeof registerDevicePushToken>[2];

function register(
  user: UserContext,
  params: Omit<RegisterParams, "deviceId"> & { deviceId?: string },
) {
  return registerDevicePushToken(env.HYPERDRIVE, user.userId, {
    ...params,
    deviceId: params.deviceId ?? `install:${params.token}`,
  });
}

function list(user: UserContext) {
  return listActiveDevicePushTokens(env.HYPERDRIVE, user.userId);
}

function ownership(user: UserContext) {
  return { postgres: env.HYPERDRIVE, userId: user.userId };
}

describe("mobile push service", () => {
  // Product decision (2026-08-08): the push shows the task's OWN title —
  // user content carries its own language (no boilerplate copy, no
  // localization problem) and says exactly which task fired. Only the
  // title and the task id travel; the rest of the payload stays out.
  it("builds a title-only task reminder payload with a task deep link", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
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
      title: "Pay rent",
      sound: "default",
      data: {
        type: "task_reminder",
        taskId: task.id,
        url: "/(tabs)/inbox",
      },
    });
    expect(Object.keys(message?.data ?? {}).sort()).toEqual([
      "taskId",
      "type",
      "url",
    ]);
    const encoded = JSON.stringify(message);
    expect(encoded).not.toContain("Do not include full task JSON");
    expect(encoded).not.toContain(notification.id);
    expect(encoded).not.toContain("2026-06-02T09:00:00.000Z");
  });

  it("carries the description as the body — flattened, truncated, omitted when empty", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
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

    const flattened = buildTaskReminderPushMessage(
      "ExponentPushToken[token-a]",
      notification,
      "line one\n- item\n\n  line two",
    );
    expect(flattened?.body).toBe("line one - item line two");

    const truncated = buildTaskReminderPushMessage(
      "ExponentPushToken[token-a]",
      notification,
      "B".repeat(200),
    );
    expect(truncated?.body).toBe(`${"B".repeat(160)}…`);

    const blank = buildTaskReminderPushMessage(
      "ExponentPushToken[token-a]",
      notification,
      "  \n ",
    );
    expect(blank && "body" in blank).toBe(false);
  });

  it("truncates long task titles without carrying fixed copy", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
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

    expect(message?.title).toBe(`${"A".repeat(80)}…`);
    expect(message && "body" in message).toBe(false);
  });

  it("truncates on code-point boundaries so emoji never split", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
    const task = await taskService.createTask(db, { title: "Emoji boundary" });
    const notification = await createNotification(db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        // 79 chars + emoji = 80 code points; the trailing Z is cut, the
        // emoji survives whole.
        title: `${"A".repeat(79)}😀Z`,
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });

    const message = buildTaskReminderPushMessage(
      "ExponentPushToken[token-a]",
      notification,
    );

    expect(message?.title).toBe(`${"A".repeat(79)}😀…`);
  });

  it("returns null for non-task reminder notifications or missing task payload", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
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

    expect(
      buildTaskReminderPushMessage("ExponentPushToken[token-a]", other),
    ).toBe(null);
    expect(
      buildTaskReminderPushMessage("ExponentPushToken[token-a]", missingTaskId),
    ).toBe(null);
  });

  it("sends one Expo message per active token with standard JSON headers", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
    const registrationA = await register(user, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    const registrationB = await register(user, {
      token: "ExponentPushToken[token-b]",
      platform: "android",
    });
    const task = await taskService.createTask(db, {
      title: "Pay rent",
      description: "Transfer to landlord\nbefore  noon",
    });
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
      ...ownership(user),
      fetch: fetchMock,
      receiptCheckAfter: new Date("2026-06-02T09:15:00.000Z"),
    });

    expect(receipts).toEqual([
      {
        receiptId: "ticket-a",
        token: "ExponentPushToken[token-b]",
        deviceId: registrationB.deviceId,
        claimId: registrationB.claimId,
        checkAfterAt: "2026-06-02T09:15:00.000Z",
      },
      {
        receiptId: "ticket-b",
        token: "ExponentPushToken[token-a]",
        deviceId: registrationA.deviceId,
        claimId: registrationA.claimId,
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
    // Description is looked up from the task at send time and
    // flattened to one line for the push body.
    expect(body.map((message: { body?: string }) => message.body)).toEqual([
      "Transfer to landlord before noon",
      "Transfer to landlord before noon",
    ]);
  });

  it("sends a transferred installation only for its latest owner", async () => {
    const userA = await createTenantDbFixture();
    const userB = await createTenantDbFixture();
    await register(userA, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "shared-install",
    });
    await register(userB, {
      token: "ExponentPushToken[token-b]",
      platform: "ios",
      deviceId: "shared-install",
    });
    const taskA = await taskService.createTask(userA.db, { title: "Task A" });
    const taskB = await taskService.createTask(userB.db, { title: "Task B" });
    const notificationA = await createNotification(userA.db, {
      kind: "task_reminder",
      taskId: taskA.id,
      payload: {
        title: "Task A",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });
    const notificationB = await createNotification(userB.db, {
      kind: "task_reminder",
      taskId: taskB.id,
      payload: {
        title: "Task B",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });
    const oldOwnerFetch = vi.fn();
    const newOwnerFetch = vi.fn(async () =>
      Response.json({ data: { status: "ok", id: "ticket-b" } }),
    );

    await expect(
      sendTaskReminderPushNotifications(userA.db, notificationA, {
        ...ownership(userA),
        fetch: oldOwnerFetch,
      }),
    ).resolves.toEqual([]);
    await sendTaskReminderPushNotifications(userB.db, notificationB, {
      ...ownership(userB),
      fetch: newOwnerFetch,
    });

    expect(oldOwnerFetch).not.toHaveBeenCalled();
    const [, init] = newOwnerFetch.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual([
      expect.objectContaining({
        to: "ExponentPushToken[token-b]",
      }),
    ]);
  });

  it("bounds the ownership-transfer race to the visible title", async () => {
    const userA = await createTenantDbFixture();
    const userB = await createTenantDbFixture();
    await register(userA, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "shared-install",
    });
    const task = await taskService.createTask(userA.db, {
      title: "Private acquisition plan",
    });
    const notification = await createNotification(userA.db, {
      kind: "task_reminder",
      taskId: task.id,
      payload: {
        title: "Private acquisition plan",
        source: "dueDate",
        triggerAt: "2026-06-02T09:00:00.000Z",
      },
    });
    let encodedRequest = "";
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      // The authority changes after A's token lookup but before the
      // provider accepts the request. Content-bearing pushes are a
      // product decision (2026-08-08), so this unavoidable race can
      // expose the task TITLE and id — and must expose nothing else
      // (no description, notification id, or timestamps).
      await register(userB, {
        token: "ExponentPushToken[token-b]",
        platform: "ios",
        deviceId: "shared-install",
      });
      encodedRequest = String(init?.body);
      return Response.json({ data: { status: "ok", id: "ticket-a" } });
    });

    await sendTaskReminderPushNotifications(userA.db, notification, {
      ...ownership(userA),
      fetch: fetchMock,
    });

    expect(JSON.parse(encodedRequest)).toEqual([
      {
        to: "ExponentPushToken[token-a]",
        title: "Private acquisition plan",
        sound: "default",
        data: {
          type: "task_reminder",
          taskId: task.id,
          url: "/(tabs)/inbox",
        },
      },
    ]);
    expect(encodedRequest).not.toContain(notification.id);
    expect(encodedRequest).not.toContain("2026-06-02T09:00:00.000Z");
  });

  it("does not call Expo for non-task reminders or invalid task reminder payloads", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
    await register(user, {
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
        ...ownership(user),
        fetch: fetchMock,
      });
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("revokes active tokens rejected by Expo as DeviceNotRegistered", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
    await register(user, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    await register(user, {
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
      ...ownership(user),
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

    expect((await list(user)).map((row) => row.token)).toEqual([
      "ExponentPushToken[token-a]",
    ]);
  });

  it("revokes active tokens rejected later by Expo push receipts", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
    const registrationA = await register(user, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
    });
    const registrationB = await register(user, {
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
        [
          {
            receiptId: "receipt-a",
            token: "ExponentPushToken[token-a]",
            deviceId: registrationA.deviceId!,
            claimId: registrationA.claimId!,
            checkAfterAt: "2026-06-02T09:15:00.000Z",
          },
          {
            receiptId: "receipt-b",
            token: "ExponentPushToken[token-b]",
            deviceId: registrationB.deviceId!,
            claimId: registrationB.claimId!,
            checkAfterAt: "2026-06-02T09:15:00.000Z",
          },
        ],
        { ...ownership(user), fetch: fetchMock },
      ),
    ).resolves.toEqual(["receipt-a", "receipt-b"]);

    expect(fetchMock).toHaveBeenCalledWith(
      "https://exp.host/--/api/v2/push/getReceipts",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ ids: ["receipt-a", "receipt-b"] }),
      }),
    );
    expect((await list(user)).map((row) => row.token)).toEqual([
      "ExponentPushToken[token-b]",
    ]);
  });

  it("ignores a stale receipt after the same token makes a new claim", async () => {
    const user = await createTenantDbFixture();
    const first = await register(user, {
      token: "ExponentPushToken[same-token]",
      platform: "ios",
      deviceId: "install-1",
    });
    const second = await register(user, {
      token: "ExponentPushToken[same-token]",
      platform: "ios",
      deviceId: "install-2",
    });

    await checkTaskReminderPushReceipts(
      [
        {
          receiptId: "stale-receipt",
          token: first.token,
          deviceId: first.deviceId!,
          claimId: first.claimId!,
          checkAfterAt: "2026-06-02T09:15:00.000Z",
        },
      ],
      {
        ...ownership(user),
        fetch: vi.fn(async () =>
          Response.json({
            data: {
              "stale-receipt": {
                status: "error",
                details: { error: "DeviceNotRegistered" },
              },
            },
          }),
        ),
      },
    );

    const [active] = await list(user);
    expect(active).toMatchObject({
      token: second.token,
      deviceId: second.deviceId,
      claimId: second.claimId,
      revokedAt: null,
    });
  });

  it("acknowledges terminal receipts but retains missing and pending provider results", async () => {
    const receipts = ["ok", "error", "missing", "pending"].map((receiptId) => ({
      receiptId,
      token: `ExponentPushToken[${receiptId}]`,
      deviceId: `device:${receiptId}`,
      claimId: `claim:${receiptId}`,
      checkAfterAt: "2035-06-02T09:15:00.000Z",
    }));
    const logger = { warn: vi.fn(), error: vi.fn() };

    const checked = await checkTaskReminderPushReceipts(receipts, {
      postgres: env.HYPERDRIVE,
      userId: "receipt-results-test",
      fetch: vi.fn(async () =>
        Response.json({
          data: {
            error: { status: "error", details: { error: "MessageTooBig" } },
            ok: { status: "ok" },
            pending: {},
            unrelated: { status: "ok" },
          },
        }),
      ),
      logger,
    });

    expect(checked).toEqual(["ok", "error"]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      "mobile-push",
      "Expo push receipt reported an error",
      { receiptId: "error", error: "MessageTooBig" },
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("does not acknowledge receipts when the provider returns no receipt data", async () => {
    const checked = await checkTaskReminderPushReceipts(
      [
        {
          receiptId: "still-pending",
          token: "ExponentPushToken[pending]",
          deviceId: "pending-device",
          claimId: "pending-claim",
          checkAfterAt: "2035-06-02T09:15:00.000Z",
        },
      ],
      {
        postgres: env.HYPERDRIVE,
        userId: "receipt-results-test",
        fetch: vi.fn(async () => Response.json({})),
      },
    );

    expect(checked).toEqual([]);
  });

  it("revokes a token when Expo returns a single DeviceNotRegistered ticket", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
    await register(user, {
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
      ...ownership(user),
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

    expect(await list(user)).toEqual([]);
  });

  it("logs non-ok provider responses without throwing", async () => {
    const user = await createTenantDbFixture();
    const { db } = user;
    await register(user, {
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
        ...ownership(user),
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
    const user = await createTenantDbFixture();
    const { db } = user;
    await register(user, {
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
        ...ownership(user),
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
