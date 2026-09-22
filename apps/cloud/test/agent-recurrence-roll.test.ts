import { env } from "cloudflare:test";
import {
  buildTaskReminderRequests,
  DAY_MS,
  taskDueDate,
  getTaskReminderTriggerAt,
  zonedTaskDate,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";

import { getTenantDb, type TenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import * as taskService from "../src/services/task";
import { rollRecurrenceAfterExecutionRun } from "../src/services/task-workflow";

async function createTenantDbFixture(): Promise<TenantDb> {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return getTenantDb(userId, userData);
}

const PAST_DUE = new Date(Date.now() - 60 * 60 * 1000);

describe("recurrence continuity after execution runs", () => {
  it("persists explicit schedule fields and rolls a date-only run in its task zone", async () => {
    const db = await createTenantDbFixture();
    const timezone = "America/New_York";
    const day = zonedTaskDate(new Date(), timezone);
    const task = await taskService.createTask(db, {
      title: "Daily in New York",
      status: "next",
      timezone,
      time: null,
      dueDate: taskDueDate(day, null, timezone),
      recurrence: { rule: "daily", strategy: "fluid" },
    });
    const rolled = await rollRecurrenceAfterExecutionRun(db, {
      taskId: task.id,
    });
    expect(rolled?.timezone).toBe(timezone);
    expect(rolled?.time).toBeNull();
    expect(rolled?.dueDate).toBe(
      taskDueDate(day.add({ days: 1 }), null, timezone).toISOString(),
    );
    expect(
      getTaskReminderTriggerAt(new Date(rolled!.dueDate!), rolled!).getTime(),
    ).toBeGreaterThan(Date.now());
    expect(
      await rollRecurrenceAfterExecutionRun(db, { taskId: task.id }),
    ).toBeNull();
  });

  it("keeps daily wall time through daylight saving and preserves legacy timezone on unrelated edits", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "Daily clock",
      status: "next",
      time: "09:00",
      timezone: "America/New_York",
      dueDate: new Date("2026-03-07T14:00:00Z"),
      recurrence: { rule: "daily", strategy: "fluid" },
    });
    const rolled = await taskService.updateTask(db, task.id, {
      status: "done",
    });
    expect(rolled?.dueDate).toBe("2026-03-08T13:00:00.000Z");
    expect(rolled?.time).toBe("09:00");
    const retimed = await taskService.updateTask(db, task.id, {
      time: "10:00",
    });
    expect(retimed?.dueDate).toBe("2026-03-08T14:00:00.000Z");
    expect(retimed?.timezone).toBe("America/New_York");

    const legacy = await taskService.createTask(db, {
      title: "Legacy",
      dueDate: PAST_DUE,
    });
    const edited = await taskService.updateTask(db, legacy.id, {
      title: "Renamed",
    });
    expect(edited?.timezone).toBeNull();
    expect(edited?.dueDate).toBe(PAST_DUE.toISOString());
  });

  it.each([0, 999])(
    "advances a date-only daily task after its midnight run (milliseconds: %s)",
    async (milliseconds) => {
      const db = await createTenantDbFixture();
      // The day's trigger is about an hour ago; its stored end is still future.
      const dueDate = new Date(Date.now() + 23 * 60 * 60 * 1000);
      dueDate.setUTCSeconds(59, milliseconds);
      const task = await taskService.createTask(db, {
        title: "Daily without a time",
        status: "next",
        dueDate,
        recurrence: { rule: "daily", strategy: "fluid" },
      });

      const rolled = await rollRecurrenceAfterExecutionRun(db, {
        taskId: task.id,
      });
      expect(rolled?.status).toBe("next");
      expect(rolled?.completedAt).toBeNull();
      const nextDue = new Date(rolled!.dueDate!);
      expect(nextDue.getTime()).toBe(dueDate.getTime() + DAY_MS);

      const [nextRun] = buildTaskReminderRequests({
        task: {
          id: task.id,
          title: task.title,
          status: "next",
          dueDate: nextDue,
          assigneeId: "liaoran-agent",
        },
        isAutomation: true,
      });
      expect(nextRun.triggerAt.getTime()).toBe(
        dueDate.getTime() + (milliseconds === 999 ? 1 : 1000),
      );
      expect(nextRun.triggerAt.getTime()).toBeGreaterThan(Date.now());
      await expect(
        rollRecurrenceAfterExecutionRun(db, { taskId: task.id }),
      ).resolves.toBeNull();
    },
  );

  it("advances a daily task with an explicit time after execution", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "Daily at a specific time",
      status: "next",
      dueDate: PAST_DUE,
      recurrence: { rule: "daily", strategy: "fluid" },
    });

    const rolled = await rollRecurrenceAfterExecutionRun(db, {
      taskId: task.id,
    });
    expect(rolled?.status).toBe("next");
    expect(new Date(rolled!.dueDate!).getTime()).toBe(
      PAST_DUE.getTime() + DAY_MS,
    );
  });

  it("advances an agent's date-only done-mark once, including the execution fallback", async () => {
    const db = await createTenantDbFixture();
    const dueDate = new Date(Date.now() + 23 * 60 * 60 * 1000);
    dueDate.setUTCSeconds(59, 999);
    const task = await taskService.createTask(db, {
      title: "Daily completed by the agent",
      status: "next",
      dueDate,
      recurrence: { rule: "daily", strategy: "fluid" },
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      const updated = await taskService.updateTask(
        db,
        task.id,
        { status: "done" },
        { actor: "agent" },
      );
      expect(updated?.status).toBe("next");
      expect(updated?.completedAt).toBeNull();
      expect(new Date(updated!.dueDate!).getTime()).toBe(
        dueDate.getTime() + DAY_MS,
      );
    }
    await expect(
      rollRecurrenceAfterExecutionRun(db, { taskId: task.id }),
    ).resolves.toBeNull();
  });

  it("rolls a past-due recurring task the agent forgot to complete", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "Counter",
      status: "next",
      dueDate: PAST_DUE,
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    });

    const rolled = await rollRecurrenceAfterExecutionRun(db, {
      taskId: task.id,
    });
    expect(rolled).not.toBeNull();

    const after = (await taskService.getTask(db, task.id)) as {
      status: string;
      dueDate: string | Date | null;
      completedAt: string | Date | null;
      agentLastRunId: string | null;
      agentLastTouchedAt: string | Date | null;
    };
    expect(after.status).toBe("next");
    expect(after.completedAt).toBeNull();
    expect(new Date(after.dueDate!).getTime()).toBeGreaterThan(Date.now());
    expect(after.agentLastRunId).toBeNull();
    expect(after.agentLastTouchedAt).toBeNull();
  });

  it("does nothing when the agent already rolled it (future due)", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "Counter",
      status: "next",
      dueDate: new Date(Date.now() + 60 * 60 * 1000),
      recurrence: { rule: "daily", strategy: "fluid" },
    });

    await expect(
      rollRecurrenceAfterExecutionRun(db, {
        taskId: task.id,
      }),
    ).resolves.toBeNull();
  });

  it("respects a deliberately parked task", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "Counter",
      status: "next",
      dueDate: PAST_DUE,
      recurrence: { rule: "daily", strategy: "fluid" },
    });
    await taskService.updateTask(db, task.id, {
      status: "blocked",
      blockerReason: "waiting on upstream",
    });

    await expect(
      rollRecurrenceAfterExecutionRun(db, {
        taskId: task.id,
      }),
    ).resolves.toBeNull();
    const after = (await taskService.getTask(db, task.id)) as {
      status: string;
    };
    expect(after.status).toBe("blocked");
  });

  it("agent done-mark is idempotent once the task has already rolled", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "hourly",
      status: "next",
      dueDate: PAST_DUE,
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    });

    // First done: due was in the past → rolls forward to a future due.
    await taskService.updateTask(
      db,
      task.id,
      { status: "done" },
      { actor: "agent" },
    );
    const due1 = new Date(
      ((await taskService.getTask(db, task.id)) as { dueDate: string }).dueDate,
    ).getTime();
    expect(due1).toBeGreaterThan(Date.now());

    // Agent retries the done-mark — must NOT advance the schedule again.
    await taskService.updateTask(
      db,
      task.id,
      { status: "done" },
      { actor: "agent" },
    );
    const due2 = new Date(
      ((await taskService.getTask(db, task.id)) as { dueDate: string }).dueDate,
    ).getTime();
    expect(due2).toBe(due1);
  });

  it("human done-mark still advances an already-rolled recurring task", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "hourly",
      status: "next",
      dueDate: PAST_DUE,
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    });

    await taskService.updateTask(
      db,
      task.id,
      { status: "done" },
      { actor: "human" },
    );
    const due1 = new Date(
      ((await taskService.getTask(db, task.id)) as { dueDate: string }).dueDate,
    ).getTime();

    // Human completing an already-rolled (future-due) occurrence still advances.
    await taskService.updateTask(
      db,
      task.id,
      { status: "done" },
      { actor: "human" },
    );
    const due2 = new Date(
      ((await taskService.getTask(db, task.id)) as { dueDate: string }).dueDate,
    ).getTime();
    expect(due2).toBeGreaterThan(due1);
  });

  it("never auto-completes a non-recurring task", async () => {
    const db = await createTenantDbFixture();
    const task = await taskService.createTask(db, {
      title: "One-shot",
      status: "next",
      dueDate: PAST_DUE,
    });

    await expect(
      rollRecurrenceAfterExecutionRun(db, {
        taskId: task.id,
      }),
    ).resolves.toBeNull();
    const after = (await taskService.getTask(db, task.id)) as {
      status: string;
    };
    expect(after.status).toBe("next");
  });
});
