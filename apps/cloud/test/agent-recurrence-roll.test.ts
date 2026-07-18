import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";

import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import * as taskService from "../src/services/task";
import { rollRecurrenceAfterExecutionRun } from "../src/services/task-workflow";

async function createUserDb(): Promise<UserDb> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return getUserDb(userId, userData);
}

const PAST_DUE = new Date(Date.now() - 60 * 60 * 1000);

describe("recurrence continuity after execution runs", () => {
  it("rolls a past-due recurring task the agent forgot to complete", async () => {
    const db = await createUserDb();
    const task = await taskService.createTask(db, {
      title: "Counter",
      status: "next",
      dueDate: PAST_DUE,
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    });

    const rolled = await rollRecurrenceAfterExecutionRun(db, {
      taskId: task.id,
      agentTaskId: crypto.randomUUID(),
    });
    expect(rolled).not.toBeNull();

    const after = (await taskService.getTask(db, task.id)) as {
      status: string;
      dueDate: string | Date | null;
      completedAt: string | Date | null;
    };
    expect(after.status).toBe("next");
    expect(after.completedAt).toBeNull();
    expect(new Date(after.dueDate!).getTime()).toBeGreaterThan(Date.now());
  });

  it("does nothing when the agent already rolled it (future due)", async () => {
    const db = await createUserDb();
    const task = await taskService.createTask(db, {
      title: "Counter",
      status: "next",
      dueDate: new Date(Date.now() + 60 * 60 * 1000),
      recurrence: { rule: "daily", strategy: "fluid" },
    });

    await expect(
      rollRecurrenceAfterExecutionRun(db, {
        taskId: task.id,
        agentTaskId: crypto.randomUUID(),
      }),
    ).resolves.toBeNull();
  });

  it("respects a deliberately parked task", async () => {
    const db = await createUserDb();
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
        agentTaskId: crypto.randomUUID(),
      }),
    ).resolves.toBeNull();
    const after = (await taskService.getTask(db, task.id)) as {
      status: string;
    };
    expect(after.status).toBe("blocked");
  });

  it("never auto-completes a non-recurring task", async () => {
    const db = await createUserDb();
    const task = await taskService.createTask(db, {
      title: "One-shot",
      status: "next",
      dueDate: PAST_DUE,
    });

    await expect(
      rollRecurrenceAfterExecutionRun(db, {
        taskId: task.id,
        agentTaskId: crypto.randomUUID(),
      }),
    ).resolves.toBeNull();
    const after = (await taskService.getTask(db, task.id)) as {
      status: string;
    };
    expect(after.status).toBe("next");
  });
});
