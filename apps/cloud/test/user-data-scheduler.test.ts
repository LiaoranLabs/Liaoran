import { SchedulerStateSchema } from "@liaoran/shared";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { getTenantDb, type TenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { listNotifications } from "../src/services/notification";
import { createTask, getTask } from "../src/services/task";
import * as taskService from "../src/services/task";
import {
  UserScheduler,
  type ReminderTask,
} from "../src/scheduling/user-scheduler";
import { UserData } from "../src/user-data";

const INTEGRITY_KEY = "reminders:integrityRepairAt:v2";
const HOUR_MS = 60 * 60 * 1000;

type DispatchResult =
  { ok: true } | { ok: false; reason: string; message: string; retryAt?: Date };

type SchedulerInternals = {
  dispatchAutoAgentRun(): Promise<DispatchResult>;
  createRunnableAgentResolver(): (id: string) => Promise<object | null>;
  scheduledAutomationUserIsActive(): Promise<boolean>;
};

function isolatedScheduler(state: DurableObjectState) {
  const background: Promise<unknown>[] = [];
  const context = {
    storage: state.storage,
    waitUntil(promise: Promise<unknown>) {
      background.push(promise);
    },
  } as DurableObjectState;
  const host: ConstructorParameters<typeof UserScheduler>[2] = {
    database() {
      throw new Error("Unexpected PostgreSQL query");
    },
    prepare: async () => undefined,
    tenantDb: () => ({}) as TenantDb,
    touchUserActivity: async () => undefined,
    notify: vi.fn(),
  };
  const scheduler = new UserScheduler(context, env, host);
  const internals = scheduler as unknown as SchedulerInternals;
  return {
    scheduler,
    internals,
    background,
    recreate: () => new UserScheduler(context, env, host),
  };
}

function scheduledTask(id: string, dueDate: Date): ReminderTask {
  return { id, title: id, status: "next", dueDate, assigneeId: "agent-1" };
}

function storedReminder(task: ReminderTask) {
  return {
    taskId: task.id,
    title: task.title,
    source: "dueDate" as const,
    triggerAt: task.dueDate!.toISOString(),
  };
}

describe("UserData scheduler RPC", () => {
  it("reads every queued category without accessing PostgreSQL or Agent DOs", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const repairedAt = Date.parse("2035-06-02T08:00:00.000Z");
      const alarmAt = repairedAt + HOUR_MS;
      await state.storage.put({
        "reminders:userId": userId,
        [INTEGRITY_KEY]: repairedAt,
        "reminder:dueDate:task-1": {
          taskId: "task-1",
          source: "dueDate",
          title: "Future task",
          triggerAt: "2035-06-02T12:00:00.000Z",
        },
        "cappedDispatch:task-2": {
          taskId: "task-2",
          agentId: "agent-1",
          triggerAt: "2035-06-02T07:00:00.000Z",
          retryAt: "2035-06-02T10:00:00.000Z",
        },
        "pushReceipt:receipt-1": {
          receiptId: "receipt-1",
          token: "private-push-token",
          deviceId: "device-1",
          claimId: "private-claim-id",
          checkAfterAt: "2035-06-02T11:00:00.000Z",
        },
      });
      await state.storage.setAlarm(alarmAt);
      const before = await state.storage.list();
      const readOnlyEnv = { ...env };
      for (const binding of ["HYPERDRIVE", "LiaoranTaskAgent"]) {
        Object.defineProperty(readOnlyEnv, binding, {
          get(): never {
            throw new Error(`Scheduler read accessed ${binding}`);
          },
        });
      }
      const reader = new UserData(state, readOnlyEnv);
      const status = await reader.getSchedulerState(userId);
      expect(SchedulerStateSchema.parse(status)).toEqual(status);
      expect(status.alarmAt).toBe(new Date(alarmAt).toISOString());
      expect(status.error).toBeNull();
      expect(status.events.map((event) => event.kind)).toEqual([
        "reminder_integrity",
        "dispatch_retry",
        "push_receipt",
        "task_reminder",
      ]);
      expect(status.events[0]).toMatchObject({
        category: "maintenance",
        scheduledAt: "2035-06-02T09:00:00.000Z",
        intervalSeconds: 3600,
      });
      expect(status.events[1]).toMatchObject({
        category: "task",
        targetId: "task-2",
        scheduledAt: "2035-06-02T10:00:00.000Z",
      });
      expect(status.events[2]).toMatchObject({
        category: "delivery",
        targetId: "device-1",
      });
      expect(JSON.stringify(status)).not.toContain("private-push-token");
      expect(JSON.stringify(status)).not.toContain("private-claim-id");
      expect(await state.storage.list()).toEqual(before);
      expect(await state.storage.getAlarm()).toBe(alarmAt);
    });
  });

  it("does not initialize identity or maintenance during an empty read", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    expect(await stub.getSchedulerState(userId)).toEqual({
      alarmAt: null,
      events: [],
      error: null,
    });
    await runInDurableObject(stub, async (_instance, state) => {
      expect(await state.storage.list()).toEqual(new Map());
      expect(await state.storage.getAlarm()).toBeNull();
    });
  });

  it("retains constructor recovery for a cold scheduler with a missing alarm", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    const before = await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.put("reminders:userId", userId);
      await state.storage.deleteAlarm();
      new UserData(state, env);
      return Date.now();
    });
    // Enter through RPC after the constructor's input gate has completed.
    const status = await stub.getSchedulerState(userId);
    await runInDurableObject(stub, async (_instance, state) => {
      const restoredAlarm = await state.storage.getAlarm();
      expect(restoredAlarm).toBeGreaterThanOrEqual(before + 60000);
      expect(restoredAlarm).toBeLessThanOrEqual(Date.now() + 60000);
      expect(status.alarmAt).toBe(new Date(restoredAlarm!).toISOString());
      expect(status.events).toEqual([
        expect.objectContaining({
          kind: "reminder_integrity",
          scheduledAt: status.alarmAt,
        }),
      ]);
      expect(await state.storage.get("identity:userId")).toBeUndefined();
      expect(await state.storage.get(INTEGRITY_KEY)).toBeUndefined();
    });
  });

  it("rejects other owners and unknown actions before changing storage", async () => {
    const userId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (instance, state) => {
      await expect(instance.getSchedulerState(otherUserId)).rejects.toThrow(
        "Invalid UserData owner",
      );
      await expect(
        instance.requestScheduleAction(otherUserId, "wake"),
      ).rejects.toThrow("Invalid UserData owner");
      await expect(
        instance.requestScheduleAction(userId, "fire" as "wake"),
      ).rejects.toThrow("Invalid scheduler action");
      expect(await state.storage.list()).toEqual(new Map());
      expect(await state.storage.getAlarm()).toBeNull();
    });
  });

  it("durably wakes without consuming queues or resetting maintenance", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (instance, state) => {
      const repairedAt = Date.now();
      const reminder = {
        taskId: "future-task",
        source: "dueDate",
        title: "Do not fire yet",
        triggerAt: "2035-06-02T12:00:00.000Z",
      };
      await state.storage.put({
        [INTEGRITY_KEY]: repairedAt,
        "reminder:dueDate:future-task": reminder,
      });
      await state.storage.setAlarm(repairedAt + HOUR_MS);
      const before = Date.now();
      expect(await instance.requestScheduleAction(userId, "wake")).toEqual({
        accepted: true,
      });
      const alarm = await state.storage.getAlarm();
      expect(alarm).toBeGreaterThanOrEqual(before);
      expect(alarm).toBeLessThanOrEqual(Date.now());
      expect(await state.storage.get(INTEGRITY_KEY)).toBe(repairedAt);
      expect(await state.storage.get("identity:userId")).toBe(userId);
      expect(await state.storage.get("reminders:userId")).toBe(userId);
      expect(await state.storage.get("reminder:dueDate:future-task")).toEqual(
        reminder,
      );
      expect(await state.storage.list({ prefix: "reminderFired:" })).toEqual(
        new Map(),
      );
      await state.storage.deleteAlarm();
    });
  });

  it("never postpones an earlier pending wake", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (instance, state) => {
      // Keep the actual alarm in the future: workerd clamps past alarms to now.
      const earlier = Date.now() + 60000;
      await state.storage.setAlarm(earlier);
      const clock = vi.spyOn(Date, "now").mockReturnValue(earlier + 1000);
      try {
        await instance.requestScheduleAction(userId, "wake");
        expect(await state.storage.getAlarm()).toBe(earlier);
      } finally {
        clock.mockRestore();
        await state.storage.deleteAlarm();
      }
    });
  });

  it("requests reconciliation on the alarm without advancing future tasks", async () => {
    const userId = crypto.randomUUID();
    await provisionUser(env, {
      userId,
      email: `${userId}@test.local`,
      name: "Scheduler owner",
    });
    const db = await getTenantDb(userId, env);
    const task = await createTask(db, {
      title: "Future reminder",
      dueDate: new Date("2035-06-02T12:00:00.000Z"),
    });
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await stub.touchUserActivity(userId);
    await runInDurableObject(stub, async (instance, state) => {
      const repairedAt = Date.now();
      await state.storage.put(INTEGRITY_KEY, repairedAt);
      await state.storage.setAlarm(repairedAt + HOUR_MS);
      const queued = await state.storage.list({ prefix: "reminder:" });
      expect(queued.size).toBe(1);
      const before = Date.now();
      expect(await instance.requestScheduleAction(userId, "reconcile")).toEqual(
        { accepted: true },
      );
      expect(await state.storage.get(INTEGRITY_KEY)).toBeUndefined();
      const alarm = await state.storage.getAlarm();
      expect(alarm).toBeGreaterThanOrEqual(before);
      expect(alarm).toBeLessThanOrEqual(Date.now());
      expect(await state.storage.list({ prefix: "reminder:" })).toEqual(queued);
      const status = await instance.getSchedulerState(userId);
      expect(
        status.events.find((event) => event.kind === "reminder_integrity"),
      ).toMatchObject({ scheduledAt: status.alarmAt });
      await instance.alarm();
      expect(await state.storage.list({ prefix: "reminder:" })).toEqual(queued);
      expect(await state.storage.list({ prefix: "reminderFired:" })).toEqual(
        new Map(),
      );
      expect(await state.storage.get<number>(INTEGRITY_KEY)).toBeGreaterThan(0);
    });
    expect((await getTask(db, task.id))?.dueDate).toEqual(task.dueDate);
    expect(await listNotifications(db)).toEqual([]);
  });
});

describe("UserScheduler alarm rounds", () => {
  it.each(["reminder", "capped"] as const)(
    "does not redispatch an unresolved %s and consumes its original occurrence on late success",
    async (queue) => {
      const userId = crypto.randomUUID();
      const stub = env.UserData.get(env.UserData.idFromName(userId));
      await runInDurableObject(stub, async (_instance, state) => {
        const { scheduler, internals, background } = isolatedScheduler(state);
        const now = new Date("2035-06-02T09:01:00.000Z");
        let clockAt = now.getTime();
        const task = scheduledTask(
          "slow-task",
          new Date("2035-06-02T09:00:00.000Z"),
        );
        const occurrence = storedReminder(task);
        const key =
          queue === "reminder"
            ? `reminder:dueDate:${task.id}`
            : `cappedDispatch:${task.id}`;
        await state.storage.put({
          "reminders:userId": userId,
          [key]:
            queue === "reminder"
              ? occurrence
              : {
                  taskId: task.id,
                  agentId: "agent-1",
                  triggerAt: occurrence.triggerAt,
                  retryAt: occurrence.triggerAt,
                },
        });
        const result = Promise.withResolvers<DispatchResult>();
        const started = Promise.withResolvers<void>();
        const clock = vi.spyOn(Date, "now").mockImplementation(() => clockAt);
        const get = vi
          .spyOn(taskService, "getTask")
          .mockResolvedValue(task as Awaited<ReturnType<typeof getTask>>);
        const resolveAgent = vi
          .spyOn(internals, "createRunnableAgentResolver")
          .mockReturnValue(async () => ({ id: "agent-1" }));
        const active = vi
          .spyOn(internals, "scheduledAutomationUserIsActive")
          .mockResolvedValue(true);
        const dispatch = vi
          .spyOn(internals, "dispatchAutoAgentRun")
          .mockImplementation(() => {
            started.resolve();
            return result.promise;
          });
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
          const firstRound = scheduler.runDue(now);
          await started.promise;
          await vi.advanceTimersByTimeAsync(10001);
          expect(await firstRound).toEqual({
            fired: 0,
            skipped: 0,
            alarm: new Date(clockAt + 60000).toISOString(),
          });
          expect(await state.storage.get(key)).toMatchObject({
            triggerAt: occurrence.triggerAt,
            retryAt: new Date(clockAt + 60000).toISOString(),
          });

          clockAt += 60000;
          expect(await scheduler.runDue(new Date(clockAt))).toMatchObject({
            fired: 0,
          });
          expect(dispatch).toHaveBeenCalledTimes(1);
          expect(await state.storage.get(key)).toMatchObject({
            triggerAt: occurrence.triggerAt,
            retryAt: new Date(clockAt + 60000).toISOString(),
          });

          result.resolve({ ok: true });
          await Promise.all(background);
          expect(await state.storage.get(key)).toBeUndefined();
          expect(
            await state.storage.get(`reminderFired:dueDate:${task.id}`),
          ).toBe(queue === "reminder" ? occurrence.triggerAt : undefined);
          expect(await state.storage.getAlarm()).toBeNull();
          expect((await scheduler.getState()).events).not.toContainEqual(
            expect.objectContaining({ targetId: task.id }),
          );
        } finally {
          result.resolve({ ok: true });
          await Promise.all(background);
          vi.useRealTimers();
          clock.mockRestore();
          get.mockRestore();
          resolveAgent.mockRestore();
          active.mockRestore();
          dispatch.mockRestore();
          await state.storage.deleteAlarm();
        }
      });
    },
  );

  it("shares the time budget across reminder and capped queues and persists its retry floor across rearm and reconstruction", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const { scheduler, internals, recreate, background } =
        isolatedScheduler(state);
      const now = new Date("2035-06-02T09:01:00.000Z");
      let clockAt = now.getTime();
      const dueAt = new Date("2035-06-02T09:00:00.000Z");
      const first = scheduledTask("a-first", dueAt);
      const remaining = scheduledTask("b-remaining", dueAt);
      const capped = scheduledTask("c-capped", dueAt);
      const parked = {
        taskId: capped.id,
        agentId: "agent-1",
        triggerAt: dueAt.toISOString(),
        retryAt: dueAt.toISOString(),
      };
      await state.storage.put({
        "reminders:userId": userId,
        [`reminder:dueDate:${first.id}`]: storedReminder(first),
        [`reminder:dueDate:${remaining.id}`]: storedReminder(remaining),
        [`cappedDispatch:${capped.id}`]: parked,
      });
      const clock = vi.spyOn(Date, "now").mockImplementation(() => clockAt);
      const tasks = new Map(
        [first, remaining, capped].map((task) => [task.id, task]),
      );
      const get = vi
        .spyOn(taskService, "getTask")
        .mockImplementation(
          async (_db, id) =>
            tasks.get(id) as Awaited<ReturnType<typeof getTask>>,
        );
      const resolveAgent = vi
        .spyOn(internals, "createRunnableAgentResolver")
        .mockReturnValue(async () => ({ id: "agent-1" }));
      const active = vi
        .spyOn(internals, "scheduledAutomationUserIsActive")
        .mockResolvedValue(true);
      const dispatch = vi
        .spyOn(internals, "dispatchAutoAgentRun")
        .mockImplementation(async () => {
          clockAt += 20001;
          return { ok: true };
        });
      try {
        const result = await scheduler.runDue(now);
        expect(result).toMatchObject({ fired: 1, skipped: 0 });
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(get.mock.calls.map(([, id]) => id)).toEqual([first.id]);
        expect(
          await state.storage.get(`reminder:dueDate:${first.id}`),
        ).toBeUndefined();
        const retryAt = clockAt + 60000;
        const deferredReminder = {
          ...storedReminder(remaining),
          retryAt: new Date(retryAt).toISOString(),
        };
        const deferredCap = {
          ...parked,
          retryAt: new Date(retryAt).toISOString(),
        };
        expect(
          await state.storage.get(`reminder:dueDate:${remaining.id}`),
        ).toEqual(deferredReminder);
        expect(await state.storage.get(`cappedDispatch:${capped.id}`)).toEqual(
          deferredCap,
        );
        expect(result.alarm).toBe(new Date(retryAt).toISOString());
        expect(await state.storage.getAlarm()).toBe(retryAt);

        // A later entity write uses a newly constructed scheduler and must
        // still honor the durable backoff for the untouched overdue queues.
        const future = {
          ...scheduledTask("future", new Date(clockAt + HOUR_MS)),
          assigneeId: null,
        };
        await recreate().reconcileTask(userId, future, new Date(clockAt));
        expect(await state.storage.getAlarm()).toBe(retryAt);
        expect(
          await state.storage.get(`reminder:dueDate:${remaining.id}`),
        ).toEqual(deferredReminder);
        expect(await state.storage.get(`cappedDispatch:${capped.id}`)).toEqual(
          deferredCap,
        );
        expect(
          await state.storage.get(`reminder:dueDate:${future.id}`),
        ).toEqual(storedReminder(future));
      } finally {
        await Promise.all(background);
        clock.mockRestore();
        get.mockRestore();
        resolveAgent.mockRestore();
        active.mockRestore();
        dispatch.mockRestore();
        await state.storage.deleteAlarm();
      }
    });
  });

  it("keeps a newer reminder and cap retry when a timed-out dispatch succeeds late", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const { scheduler, internals, background } = isolatedScheduler(state);
      const now = new Date("2035-06-02T09:01:00.000Z");
      const task = scheduledTask(
        "same-task",
        new Date("2035-06-02T09:00:00.000Z"),
      );
      const oldReminder = storedReminder(task);
      await state.storage.put({
        "reminders:userId": userId,
        [`reminder:dueDate:${task.id}`]: oldReminder,
      });
      const result = Promise.withResolvers<DispatchResult>();
      const started = Promise.withResolvers<void>();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now.getTime());
      const get = vi
        .spyOn(taskService, "getTask")
        .mockResolvedValue(task as Awaited<ReturnType<typeof getTask>>);
      const resolveAgent = vi
        .spyOn(internals, "createRunnableAgentResolver")
        .mockReturnValue(async () => ({ id: "agent-1" }));
      const active = vi
        .spyOn(internals, "scheduledAutomationUserIsActive")
        .mockResolvedValue(true);
      const dispatch = vi
        .spyOn(internals, "dispatchAutoAgentRun")
        .mockImplementation(() => {
          started.resolve();
          return result.promise;
        });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const round = scheduler.runDue(now);
        await started.promise;
        await vi.advanceTimersByTimeAsync(10001);
        expect(await round).toMatchObject({ fired: 0, skipped: 0 });
        expect(
          await state.storage.get(`reminder:dueDate:${task.id}`),
        ).toMatchObject(oldReminder);

        const newerReminder = {
          ...oldReminder,
          triggerAt: "2035-06-02T10:00:00.000Z",
        };
        const newerRetry = {
          taskId: task.id,
          agentId: "agent-1",
          triggerAt: newerReminder.triggerAt,
          retryAt: "2035-06-03T00:00:00.000Z",
        };
        await state.storage.put({
          [`reminder:dueDate:${task.id}`]: newerReminder,
          [`cappedDispatch:${task.id}`]: newerRetry,
          [`reminderFired:dueDate:${task.id}`]: newerReminder.triggerAt,
        });

        result.resolve({ ok: true });
        await Promise.all(background);
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(await state.storage.get(`reminder:dueDate:${task.id}`)).toEqual(
          newerReminder,
        );
        expect(await state.storage.get(`cappedDispatch:${task.id}`)).toEqual(
          newerRetry,
        );
        expect(
          await state.storage.get(`reminderFired:dueDate:${task.id}`),
        ).toBe(newerReminder.triggerAt);
      } finally {
        result.resolve({ ok: true });
        await Promise.all(background);
        vi.useRealTimers();
        clock.mockRestore();
        get.mockRestore();
        resolveAgent.mockRestore();
        active.mockRestore();
        dispatch.mockRestore();
        await state.storage.deleteAlarm();
      }
    });
  });
});

it("acknowledges a skipped recurring task without reporting a fired Agent run", async () => {
  const userId = crypto.randomUUID();
  const stub = env.UserData.get(env.UserData.idFromName(userId));
  await runInDurableObject(stub, async (_instance, state) => {
    const { scheduler, internals, background } = isolatedScheduler(state);
    const now = new Date("2035-06-02T09:01:00.000Z");
    const task = {
      ...scheduledTask("skip-recurring", new Date("2035-06-02T09:00:00.000Z")),
      recurrence: {
        rule: "interval" as const,
        intervalMinutes: 60,
        strategy: "fluid" as const,
      },
    };
    await state.storage.put({
      "reminders:userId": userId,
      [`reminder:dueDate:${task.id}`]: storedReminder(task),
    });
    const clock = vi.spyOn(Date, "now").mockReturnValue(now.getTime());
    const get = vi.spyOn(taskService, "getTask")
      .mockResolvedValue(task as Awaited<ReturnType<typeof getTask>>);
    const resolveAgent = vi.spyOn(internals, "createRunnableAgentResolver")
      .mockReturnValue(async () => ({ id: "agent-1" }));
    const active = vi.spyOn(internals, "scheduledAutomationUserIsActive")
      .mockResolvedValue(true);
    const dispatch = vi.spyOn(internals, "dispatchAutoAgentRun")
      .mockResolvedValue({ ok: true, skipped: true } as DispatchResult);
    try {
      expect(await scheduler.runDue(now)).toMatchObject({ fired: 0, skipped: 1 });
      expect(await state.storage.get(`reminder:dueDate:${task.id}`)).toBeUndefined();
      expect(await state.storage.get(`reminderFired:dueDate:${task.id}`))
        .toBe(task.dueDate!.toISOString());
      expect(dispatch).toHaveBeenCalledTimes(1);
    } finally {
      await Promise.all(background);
      for (const spy of [clock, get, resolveAgent, active, dispatch]) spy.mockRestore();
      await state.storage.deleteAlarm();
    }
  });
});
