import {
  REMINDER_DELIVERY_GRACE_MS,
  SYNC_PROTOCOL_VERSION,
  type TaskSyncRow,
} from "@liaoran/shared";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { drainTestBackgroundWork } from "../src/test-worker";
import { queryTenant } from "./postgres-helpers";

import {
  isQuietScheduledAutomation,
  TASK_ASSISTANT_MODE_MARKER,
} from "../src/lib/task-automation-mode";
import {
  SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS,
  USER_ACTIVITY_PREFERENCE_KEY,
} from "../src/lib/user-activity";
import userOpLogSource from "../src/user-data.ts?raw";
import { setQuotaOverride } from "./billing-helpers";

import { getTenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import * as agentService from "../src/services/agent";
import { listComments } from "../src/services/comment";
import { listNotifications } from "../src/services/notification";
import * as taskService from "../src/services/task";

function taskSyncRow(
  id: string,
  overrides: Partial<TaskSyncRow> = {},
): TaskSyncRow {
  const now = "2035-06-01T00:00:00.000Z";
  return {
    id,
    title: "Task",
    status: "inbox",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    timeEstimate: null,
    isFocusedToday: null,
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    trigger: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    rev: null,
    revBy: null,
    archivedAt: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function createUser() {
  const userId = crypto.randomUUID();
  const userData = { ...env, IS_DEV: "1" };
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Reminder OpLog User",
  });
  const db = await getTenantDb(userId, userData);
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

async function connectOpLog(
  stub: DurableObjectStub,
  userId: string,
): Promise<WebSocket> {
  const response = await stub.fetch("https://user-data.test/connect", {
    headers: { upgrade: "websocket", "x-liaoran-user-id": userId },
  });
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  expect(ws).not.toBeNull();
  ws!.accept();
  await expect(nextMessage(ws!)).resolves.toMatchObject({
    type: "sync.changed",
    head: expect.any(Number),
    opCount: 0,
  });
  return ws!;
}

function nextMessage(ws: WebSocket): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Timed out waiting for WebSocket message")),
      1000,
    );
    ws.addEventListener(
      "message",
      (event) => {
        clearTimeout(timeout);
        resolve(JSON.parse(event.data as string));
      },
      { once: true },
    );
  });
}

describe("UserData task reminders", () => {
  it("loads the description used to recognize quiet scheduled automation", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Quiet coordinator",
      description: `Instructions\n${TASK_ASSISTANT_MODE_MARKER}`,
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      recurrence: {
        rule: "interval",
        intervalMinutes: 60,
        strategy: "fluid",
      },
    });

    const tasks = await (
      stub as unknown as {
        readReminderTasks(taskIds: readonly string[]): Promise<
          Map<
            string,
            {
              description?: string | null;
              recurrence?: unknown;
            }
          >
        >;
      }
    ).readReminderTasks([task.id]);

    expect(tasks.get(task.id)?.description).toContain(
      TASK_ASSISTANT_MODE_MARKER,
    );
    expect(isQuietScheduledAutomation(tasks.get(task.id)!)).toBe(true);
  });

  it("stores client activity monotonically in PostgreSQL", async () => {
    const { stub, userId } = await createUser();
    await stub.touchUserActivity(userId, "2035-06-02T09:01:00.000Z");
    await stub.touchUserActivity(userId, "2035-06-01T09:01:00.000Z");

    await expect(
      queryTenant(userId, "SELECT value FROM user_preferences WHERE key = $1", [
        USER_ACTIVITY_PREFERENCE_KEY,
      ]),
    ).resolves.toEqual({ rows: [["2035-06-02T09:01:00.000Z"]] });
  });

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
      "sendTaskReminderPushNotifications(db, notification,",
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
    expect(userOpLogSource).toContain("checkTaskReminderPushReceipts");
    expect(userOpLogSource).toContain(
      'const PUSH_RECEIPT_PREFIX = "pushReceipt:"',
    );
    expect(userOpLogSource).toContain("storePushReceiptChecks(receipts)");
    expect(userOpLogSource).toContain(
      "schedulePushReceiptProcessing(userId, receipts)",
    );
    expect(userOpLogSource).not.toContain(
      "await this.processDuePushReceipts(db, now)",
    );

    const sendIndex = userOpLogSource.indexOf(
      "sendTaskReminderPushNotifications(db, notification,",
    );
    const storeIndex = userOpLogSource.indexOf(
      "storePushReceiptChecks(receipts)",
      sendIndex,
    );
    const rearmIndex = userOpLogSource.indexOf(
      "await this.rearmAlarm()",
      storeIndex,
    );
    const receiptCheckIndex = userOpLogSource.indexOf(
      "checkTaskReminderPushReceipts(receipts,",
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

  it("schedules the reminder from a task entity write without explicit reconcile", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Water plants",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });

    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: [
        {
          taskId: task.id,
          title: "Water plants",
          source: "dueDate",
          triggerAt: "2035-06-02T09:00:00.000Z",
        },
      ],
      cappedDispatches: [],
      alarm: "2035-06-02T09:00:00.000Z",
    });
  });

  it("clears the reminder when the task completes through an entity write", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Ship build",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    await taskService.updateTask(db, task.id, { status: "done" });

    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: [],
      cappedDispatches: [],
      alarm: null,
    });
  });

  it("pauses someday and blocked reminders, then re-arms them on next", async () => {
    const { db, stub, userId } = await createUser();
    const dueDate = new Date("2035-06-02T09:00:00.000Z");
    const [agent] = await agentService.listAgents(db, { persona: "liaoran" });
    expect(agent).toBeDefined();
    expect(agent?.botConfig).not.toBeNull();
    const task = await taskService.createTask(db, {
      title: "Daily round",
      status: "next",
      dueDate,
      assigneeId: agent!.id,
    });

    for (const status of ["someday", "blocked"] as const) {
      await taskService.updateTask(db, task.id, { status });
      await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
        reminders: [],
        cappedDispatches: [],
        alarm: null,
      });

      await taskService.updateTask(db, task.id, { status: "next" });
      await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
        reminders: [
          {
            taskId: task.id,
            title: "Daily round",
            source: "dueDate",
            triggerAt: dueDate.toISOString(),
          },
        ],
        cappedDispatches: [],
        alarm: dueDate.toISOString(),
      });
    }
  });

  it("records the push owner from the entity write so the alarm can fire", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Renew passport",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    const notifications = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.taskId).toBe(task.id);
  });

  it("schedules the reminder from a client sync mutation", async () => {
    const { stub, userId } = await createUser();
    const taskId = crypto.randomUUID();
    const activityFloor = Date.now();
    const response = await stub.fetch(
      `https://user-data.test/sync/mutate?schemaHash=${SYNC_PROTOCOL_VERSION}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-liaoran-user-id": userId,
        },
        body: JSON.stringify({
          batchId: crypto.randomUUID(),
          transactions: [
            {
              clientId: crypto.randomUUID(),
              clientTxId: crypto.randomUUID(),
              action: "INSERT",
              modelName: "tasks",
              modelId: taskId,
              payload: taskSyncRow(taskId, {
                title: "Book flights",
                dueDate: "2035-06-02T09:00:00.000Z",
              }),
            },
          ],
        }),
      },
    );
    expect(response.status).toBe(200);
    const [[activityAt]] = (
      await queryTenant(
        userId,
        "SELECT value FROM user_preferences WHERE key = $1",
        [USER_ACTIVITY_PREFERENCE_KEY],
      )
    ).rows as [[string]];
    expect(new Date(activityAt).getTime()).toBeGreaterThanOrEqual(
      activityFloor,
    );
    expect(new Date(activityAt).getTime()).toBeLessThanOrEqual(Date.now());

    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: [
        {
          taskId,
          title: "Book flights",
          source: "dueDate",
          triggerAt: "2035-06-02T09:00:00.000Z",
        },
      ],
      cappedDispatches: [],
      alarm: "2035-06-02T09:00:00.000Z",
    });
  });

  it("stores an eligible reminder and arms alarm", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Pay rent",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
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
          source: "dueDate",
          triggerAt: "2035-06-02T09:00:00.000Z",
        },
      ],
      cappedDispatches: [],
      alarm: "2035-06-02T09:00:00.000Z",
    });

    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: (result as { reminders: unknown }).reminders,
      cappedDispatches: [],
      alarm: "2035-06-02T09:00:00.000Z",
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
    expect(notifications[0]?.entityId).toBe(`task_reminder:dueDate:${task.id}`);
  });

  it("broadcasts notification.changed when a due reminder writes a notification", async () => {
    const { db, stub, userId } = await createUser();
    const ws = await connectOpLog(stub, userId);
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

    // Notifications left the entity sync — the bell refresh signal is
    // its own event now, and no sync op is minted for the write.
    await expect(messagePromise).resolves.toMatchObject({
      type: "notification.changed",
    });
    ws.close();
  });

  it("skips stale reminder when task completed before alarm fire", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "File taxes",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    await taskService.updateTask(db, task.id, { status: "done" });
    // Entity writes reconcile reminders away on completion, so inject a
    // stale stored reminder through the reconcile endpoint (pre-done task
    // snapshot) to exercise the fire-time recheck safety net.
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
      fired: 0,
      skipped: 1,
      alarm: null,
    });

    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(0);
  });

  it("dispatches an agent run before the push path in the fire loop", () => {
    // Source anchor (house style, see the fanout-order tests above):
    // the scheduled agent dispatch runs after the stale-reminder
    // recheck and before notification creation, consumes the reminder
    // on success, and any decline falls through to the push path.
    const recheckIndex = userOpLogSource.indexOf(
      "request?.triggerAt.toISOString() !== reminder.triggerAt",
    );
    // The parked-dispatch retry calls the same helper earlier in the
    // file — anchor on the fire loop's call by searching past the
    // recheck.
    const dispatchIndex = userOpLogSource.indexOf(
      "this.dispatchScheduledRun(db, userId, {",
      recheckIndex,
    );
    const createNotificationCallIndex = userOpLogSource.indexOf(
      "await createTaskReminderNotification(db, {",
      dispatchIndex,
    );
    expect(recheckIndex).toBeGreaterThan(-1);
    expect(dispatchIndex).toBeGreaterThan(recheckIndex);
    expect(createNotificationCallIndex).toBeGreaterThan(dispatchIndex);
    expect(userOpLogSource).toContain("agentAutoRunsPerDay");
    // Dispatch failures must never take the reminder down with them.
    expect(userOpLogSource).toContain("auto agent dispatch failed");
  });

  it("schedules a date-only due at the day's local midnight when the task has an assignee", async () => {
    const { db, stub, userId } = await createUser();
    // Picker-style date-only sentinel: end of day.
    const endOfDay = new Date("2035-06-02T00:00:00.000Z");
    endOfDay.setHours(23, 59, 59, 999);
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Due today, no time picked",
      dueDate: endOfDay,
      assigneeId: agent.id,
    });

    const state = (await getJson(stub, "/reminders/_test-list")) as {
      reminders: { taskId: string; triggerAt: string }[];
    };
    expect(state.reminders).toHaveLength(1);
    expect(state.reminders[0]?.taskId).toBe(task.id);
    expect(state.reminders[0]?.triggerAt).toBe("2035-06-02T00:00:00.000Z");
  });

  it("re-anchors a date-only daily automation set to today after its trigger grace", async () => {
    const { db, stub, userId } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    // Model a user's local end-of-today two hours before their midnight.
    // The raw EOD value is still future, while its effective day-start
    // trigger is almost 22 hours stale — the mismatch behind this bug.
    const endOfToday = new Date(Date.now() + 2 * 60 * 60 * 1000);
    endOfToday.setUTCSeconds(59, 999);
    const task = await taskService.createTask(db, {
      title: "Daily date-only automation",
      dueDate: endOfToday,
      recurrence: { rule: "daily", strategy: "fluid" },
    });

    // Assigning Liaoran is the write that activates the automation. Its
    // recurring anchor must move to tomorrow before deriving the reminder.
    await taskService.updateTask(db, task.id, { assigneeId: agent.id });

    const updated = await taskService.getTask(db, task.id);
    const nextDue = new Date(updated!.dueDate as unknown as string);
    expect(nextDue.getTime() - endOfToday.getTime()).toBe(24 * 60 * 60 * 1000);
    const nextTrigger = new Date(endOfToday.getTime() + 1).toISOString();
    const state = (await getJson(stub, "/reminders/_test-list")) as {
      reminders: { taskId: string; triggerAt: string }[];
      alarm: string | null;
    };
    expect(state.reminders).toEqual([
      expect.objectContaining({ taskId: task.id, triggerAt: nextTrigger }),
    ]);
    expect(state.alarm).toBe(nextTrigger);
  });

  it("drops a date-only trigger silently when dispatch declines (never a midnight push)", async () => {
    const { db, stub, userId } = await createUser();
    await stub.touchUserActivity(userId, "2035-06-02T00:05:00.000Z");
    const endOfDay = new Date("2035-06-02T00:00:00.000Z");
    endOfDay.setHours(23, 59, 59, 999);
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    await taskService.createTask(db, {
      title: "Date-only, dispatch will decline",
      dueDate: endOfDay,
      assigneeId: agent.id,
    });

    // No AI provider in the test env, so the dispatch declines. A
    // date-only trigger must then vanish silently — its midnight
    // trigger time is not a push hour.
    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T00:05:00.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 0, skipped: 1, alarm: null });

    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(0);
  });

  it("keeps skipping date-only dues without an assignee", async () => {
    const { db, stub, userId } = await createUser();
    const endOfDay = new Date("2035-06-02T00:00:00.000Z");
    endOfDay.setHours(23, 59, 59, 999);
    await taskService.createTask(db, {
      title: "Unassigned date-only",
      dueDate: endOfDay,
    });

    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: [],
      cappedDispatches: [],
      alarm: null,
    });
  });

  it("reminds at a UTC-midnight instant (08:00 UTC+8 is a real time, not date-only)", async () => {
    const { db, stub, userId } = await createUser();
    // The classic Chinese-morning reminder: 08:00 UTC+8 == 00:00:00Z.
    // The old midnight heuristic misread this as date-only and never
    // scheduled it.
    const task = await taskService.createTask(db, {
      title: "Morning standup",
      dueDate: new Date("2035-06-02T00:00:00.000Z"),
    });

    const state = (await getJson(stub, "/reminders/_test-list")) as {
      reminders: { taskId: string; triggerAt: string }[];
    };
    expect(state.reminders).toHaveLength(1);
    expect(state.reminders[0]?.taskId).toBe(task.id);
    expect(state.reminders[0]?.triggerAt).toBe("2035-06-02T00:00:00.000Z");
  });

  it("keeps a just-past unfired reminder deliverable through the grace window", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Racing the alarm",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });

    // A task write lands 5 minutes after the trigger, before the alarm
    // ran. The reconcile must KEEP the pending entry (it is still
    // deliverable), not erase it — that was the disappearing-reminder
    // bug.
    await postJson(stub, "/reminders/reconcile-task", {
      userId,
      task,
      now: "2035-06-02T09:05:00.000Z",
    });

    const state = (await getJson(stub, "/reminders/_test-list")) as {
      reminders: { taskId: string; triggerAt: string }[];
    };
    expect(state.reminders).toHaveLength(1);
    expect(state.reminders[0]?.triggerAt).toBe("2035-06-02T09:00:00.000Z");
  });

  it("never re-creates an already-fired trigger inside the grace window", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Fired once",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    // A task write minutes later must not resurrect the delivered
    // trigger (grace keeps past triggers alive; the fired marker is
    // the double-fire guard).
    await postJson(stub, "/reminders/reconcile-task", {
      userId,
      task,
      now: "2035-06-02T09:05:00.000Z",
    });
    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: [],
      cappedDispatches: [],
      alarm: null,
    });
    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(1);
  });

  it("drops an expired reminder silently instead of firing it late", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Stale entry",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    // Simulate residue: the entry was stored while the due was future,
    // then the DO sat idle past the staleness grace.
    await postJson(stub, "/reminders/reconcile-task", {
      userId,
      task,
      now: "2035-06-02T08:00:00.000Z",
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T11:00:01.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 0, skipped: 1, alarm: null });

    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(0);
    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: [],
      cappedDispatches: [],
      alarm: null,
    });
  });

  it("still fires a reminder that is late but within the staleness grace", async () => {
    const { db, stub, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Slightly late",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:30:00.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    const notifications = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.taskId).toBe(task.id);
  });

  it("falls back to a plain reminder when the assignee is not a runnable agent", async () => {
    const { db, stub, userId } = await createUser();
    // A human teammate row: assignee exists but botConfig is null, so
    // agentIsRunnable is false and the fire must take the push path.
    const task = await taskService.createTask(db, {
      title: "Prepare quarterly review",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: crypto.randomUUID(),
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    const notifications = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.taskId).toBe(task.id);
  });

  it("re-anchors a recurring task whose trigger is stale when touched", async () => {
    const { db, stub, userId } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const originalDue = new Date(
      Date.now() - REMINDER_DELIVERY_GRACE_MS - 10 * 60 * 1000,
    );
    // The classic "assign an agent to an overdue recurring task" case,
    // beyond the late-delivery grace so the missed occurrence is stale.
    const task = await taskService.createTask(db, {
      title: "Overdue loop",
      dueDate: originalDue,
      recurrence: {
        rule: "interval",
        intervalMinutes: 60,
        strategy: "fluid",
      },
    });

    // Any task write triggers reconcile — assigning the agent is the
    // exact gesture from the bug report.
    await taskService.updateTask(db, task.id, { assigneeId: agent.id });

    const updated = await taskService.getTask(db, task.id);
    const due = new Date(updated!.dueDate as unknown as string);
    // Advanced to a FUTURE occurrence, phase-preserved on the minute grid.
    expect(due.getTime()).toBeGreaterThan(Date.now());
    expect((due.getTime() - originalDue.getTime()) % (60 * 60 * 1000)).toBe(0);

    const state = (await getJson(stub, "/reminders/_test-list")) as {
      reminders: { taskId: string; triggerAt: string }[];
    };
    const reminder = state.reminders.find((r) => r.taskId === task.id);
    expect(reminder?.triggerAt).toBe(due.toISOString());
  });

  it("leaves an unassigned overdue recurring task anchored — the missed occurrence stays the human's overdue work", async () => {
    const { db, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Human loop",
      dueDate: new Date("2035-06-02T08:50:00.000Z"),
      recurrence: { rule: "interval", intervalMinutes: 1, strategy: "fluid" },
    });
    // Touch it without assigning an agent — re-anchoring here would
    // silently auto-skip (auto-"complete") the occurrence the human
    // still owes.
    await taskService.updateTask(db, task.id, { priority: "high" });
    const updated = await taskService.getTask(db, task.id);
    expect(new Date(updated!.dueDate as unknown as string).toISOString()).toBe(
      "2035-06-02T08:50:00.000Z",
    );
  });

  it("keeps a blocked recurring task paused instead of re-anchoring it", async () => {
    const { db, userId } = await createUser();
    const task = await taskService.createTask(db, {
      title: "Stalled loop",
      dueDate: new Date("2035-06-02T08:50:00.000Z"),
      recurrence: { rule: "interval", intervalMinutes: 1, strategy: "fluid" },
    });
    await taskService.updateTask(db, task.id, {
      status: "blocked",
      blockerReason: "Scheduled run could not start (test): paused",
    });
    // Touch it again — blocked must stay anchored in the past.
    await taskService.updateTask(db, task.id, { priority: "high" });
    const updated = await taskService.getTask(db, task.id);
    expect(new Date(updated!.dueDate as unknown as string).toISOString()).toBe(
      "2035-06-02T08:50:00.000Z",
    );
  });

  it("advances an inactive user's recurring agent task without dispatching or notifying", async () => {
    const { db, stub, userId } = await createUser();
    const fireAt = new Date("2035-06-02T09:01:00.000Z");
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const recurrence = {
      rule: "interval" as const,
      intervalMinutes: 60,
      strategy: "fluid" as const,
    };
    const task = await taskService.createTask(db, {
      title: "User-created hourly loop",
      status: "next",
      description: "A normal recurring automation without a built-in marker.",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
      recurrence,
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: fireAt.toISOString(),
      }),
    ).resolves.toEqual({
      ok: true,
      fired: 0,
      skipped: 1,
      alarm: "2035-06-02T10:00:00.000Z",
    });

    const advanced = await taskService.getTask(db, task.id);
    expect(advanced).toMatchObject({
      status: "next",
      recurrence,
      blockerReason: null,
    });
    expect(new Date(advanced!.dueDate as unknown as string).toISOString()).toBe(
      "2035-06-02T10:00:00.000Z",
    );
    await expect(
      agentService.listTasksForCard(db, task.id),
    ).resolves.toHaveLength(0);
    await expect(listComments(db, task.id)).resolves.toHaveLength(0);
    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(0);
    await expect(getJson(stub, "/reminders/_test-list")).resolves.toEqual({
      reminders: [
        {
          taskId: task.id,
          title: "User-created hourly loop",
          source: "dueDate",
          triggerAt: "2035-06-02T10:00:00.000Z",
        },
      ],
      cappedDispatches: [],
      alarm: "2035-06-02T10:00:00.000Z",
    });
  });

  it("keeps a recurring agent task active at exactly the 72-hour boundary", async () => {
    const { db, stub, userId } = await createUser();
    const fireAt = new Date("2035-06-02T09:01:00.000Z");
    await stub.touchUserActivity(
      userId,
      new Date(
        fireAt.getTime() - SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS,
      ).toISOString(),
    );
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Boundary loop",
      status: "next",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
      recurrence: {
        rule: "interval",
        intervalMinutes: 60,
        strategy: "fluid",
      },
    });

    // No AI provider in the test environment. Reaching the ordinary
    // provider-decline path proves that exactly 72h is still admitted.
    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: fireAt.toISOString(),
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    await drainTestBackgroundWork();
    const blocked = await taskService.getTask(db, task.id);
    expect(blocked?.status).toBe("blocked");
    expect(blocked?.blockerReason).toContain("could not start");
    await expect(listComments(db, task.id)).resolves.toHaveLength(1);
    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(1);
  });

  it("turns an inactive user's one-shot agent schedule into a human reminder", async () => {
    const { db, stub, userId } = await createUser();
    const fireAt = new Date("2035-06-02T09:01:00.000Z");
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "One-shot handoff",
      status: "next",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
    });

    // The activity gate skips the Agent run but falls through to the ordinary
    // human reminder, so the one-shot deadline is not silently swallowed.
    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: fireAt.toISOString(),
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    expect(await taskService.getTask(db, task.id)).toMatchObject({
      status: "next",
      recurrence: null,
      blockerReason: null,
    });
    await expect(
      agentService.listTasksForCard(db, task.id),
    ).resolves.toHaveLength(0);
    await expect(listComments(db, task.id)).resolves.toHaveLength(0);
    const notifications = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.taskId).toBe(task.id);
  });

  it("blocks a recurring task and comments the reason when dispatch is declined", async () => {
    const { db, stub, userId } = await createUser();
    const fireAt = new Date("2035-06-02T09:01:00.000Z");
    await stub.touchUserActivity(userId, fireAt.toISOString());
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Minute loop",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
      recurrence: { rule: "interval", intervalMinutes: 1, strategy: "fluid" },
    });

    // No AI provider in the test env → the scheduled dispatch declines.
    // A recurring task's loop dies right here (no run → no roll → no
    // re-armed reminder), so the stall must be surfaced on the task.
    await postJson(stub, "/reminders/_test-fire", {
      now: fireAt.toISOString(),
    });

    // The status and comment are separate asynchronous PostgreSQL writes.
    // Wait for the entire background job, not just its first visible write.
    await drainTestBackgroundWork();
    const blocked = await taskService.getTask(db, task.id);
    expect(blocked?.status).toBe("blocked");
    expect(blocked?.blockerReason).toContain("could not start");

    const comments = await listComments(db, task.id);
    expect(comments).toHaveLength(1);
    expect(comments[0]?.userId).toBe(agent.id);
    expect(comments[0]?.text).toContain("could not start");

    // The human still gets the reminder push path.
    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(1);
  });

  it("parks a cap-declined scheduled run and retries it when the daily cap resets", async () => {
    const { db, stub, userId } = await createUser();
    await stub.touchUserActivity(userId, "2035-06-02T09:01:00.000Z");
    await setQuotaOverride(userId, { agentAutoRunsPerDay: 0 });
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Capped loop",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
      recurrence: { rule: "interval", intervalMinutes: 1, strategy: "fluid" },
    });

    // Cap declined → NOT blocked; parked for the next UTC-midnight
    // window with the alarm armed to cover it.
    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toEqual({
      ok: true,
      fired: 0,
      skipped: 1,
      alarm: "2035-06-03T00:00:00.000Z",
    });

    expect((await taskService.getTask(db, task.id))?.status).toBe("inbox");
    const comments = await listComments(db, task.id);
    expect(comments).toHaveLength(1);
    expect(comments[0]?.userId).toBe(agent.id);
    expect(comments[0]?.text).toContain("retry automatically");

    const state = (await getJson(stub, "/reminders/_test-list")) as {
      reminders: unknown[];
      cappedDispatches: { taskId: string; retryAt: string }[];
    };
    expect(state.reminders).toHaveLength(0);
    expect(state.cappedDispatches).toMatchObject([
      { taskId: task.id, retryAt: "2035-06-03T00:00:00.000Z" },
    ]);

    // Still capped when the window reopens → re-parked for the next one.
    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-03T00:01:00.000Z",
      }),
    ).resolves.toEqual({
      ok: true,
      fired: 0,
      skipped: 0,
      alarm: "2035-06-04T00:00:00.000Z",
    });
    expect((await taskService.getTask(db, task.id))?.status).toBe("inbox");

    // Cap lifted: the retry goes back through the normal dispatch path.
    // The test env has no AI provider, so it declines there — which must
    // now surface as a stall (blocked + comment) and drop the parked
    // entry rather than re-parking forever.
    await setQuotaOverride(userId, null);
    await postJson(stub, "/reminders/_test-fire", {
      now: "2035-06-04T00:01:00.000Z",
    });

    const blocked = await taskService.getTask(db, task.id);
    expect(blocked?.status).toBe("blocked");
    expect(blocked?.blockerReason).toContain("could not start");
    const after = (await getJson(stub, "/reminders/_test-list")) as {
      cappedDispatches: unknown[];
    };
    expect(after.cappedDispatches).toHaveLength(0);
  });

  it("turns an inactive capped one-shot retry into a human reminder", async () => {
    const { db, stub, userId } = await createUser();
    await stub.touchUserActivity(userId, "2035-06-02T09:01:00.000Z");
    await setQuotaOverride(userId, { agentAutoRunsPerDay: 0 });
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "One-shot after cap reset",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toMatchObject({
      ok: true,
      fired: 0,
      skipped: 1,
      alarm: "2035-06-03T00:00:00.000Z",
    });

    // Simulate the account becoming inactive while this one-shot is parked.
    // A direct tenant SQL write is intentional here: the public activity RPC is
    // monotonic and correctly refuses to move a real user's clock backwards.
    await queryTenant(
      userId,
      "UPDATE user_preferences SET value = $1 WHERE key = $2",
      ["2035-05-29T00:00:00.000Z", USER_ACTIVITY_PREFERENCE_KEY],
    );

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-03T00:01:00.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    await expect(
      agentService.listTasksForCard(db, task.id),
    ).resolves.toHaveLength(0);
    const notifications = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.taskId).toBe(task.id);
    const state = (await getJson(stub, "/reminders/_test-list")) as {
      cappedDispatches: unknown[];
    };
    expect(state.cappedDispatches).toHaveLength(0);
  });

  it("drops a capped occurrence after the user changes its due time", async () => {
    const { db, stub, userId } = await createUser();
    await stub.touchUserActivity(userId, "2035-06-03T00:01:00.000Z");
    await setQuotaOverride(userId, { agentAutoRunsPerDay: 0 });
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Rescheduled one-shot",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
    });

    await postJson(stub, "/reminders/_test-fire", {
      now: "2035-06-02T09:01:00.000Z",
    });
    await taskService.updateTask(db, task.id, {
      dueDate: new Date("2035-06-04T09:00:00.000Z"),
    });

    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-03T00:01:00.000Z",
      }),
    ).resolves.toEqual({
      ok: true,
      fired: 0,
      skipped: 0,
      alarm: "2035-06-04T09:00:00.000Z",
    });

    await expect(
      agentService.listTasksForCard(db, task.id),
    ).resolves.toHaveLength(0);
    await expect(
      listNotifications(db, { kind: "task_reminder", limit: 10 }),
    ).resolves.toHaveLength(0);
    const state = (await getJson(stub, "/reminders/_test-list")) as {
      cappedDispatches: unknown[];
      reminders: { triggerAt: string }[];
    };
    expect(state.cappedDispatches).toHaveLength(0);
    expect(state.reminders).toMatchObject([
      { triggerAt: "2035-06-04T09:00:00.000Z" },
    ]);
  });

  it("falls back to a plain reminder when dispatch is declined (no provider binding)", async () => {
    const { db, stub, userId } = await createUser();
    await stub.touchUserActivity(userId, "2035-06-02T09:01:00.000Z");
    const agent = await agentService.createAgent(db, {
      name: "Scheduler",
      persona: "assistant",
      systemPrompt: "You schedule things.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Send weekly digest",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      assigneeId: agent.id,
    });

    // The test env has no AI provider configured, so the dispatch
    // sequence runs (runnable agent, cap not hit) and then declines at
    // the provider binding — the reminder must still reach the human.
    await expect(
      postJson(stub, "/reminders/_test-fire", {
        now: "2035-06-02T09:01:00.000Z",
      }),
    ).resolves.toEqual({ ok: true, fired: 1, skipped: 0, alarm: null });

    const notifications = await listNotifications(db, {
      kind: "task_reminder",
      limit: 10,
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.taskId).toBe(task.id);
  });
});
