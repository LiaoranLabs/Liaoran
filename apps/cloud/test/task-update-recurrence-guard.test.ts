import { describe, expect, it } from "vitest";

import type { TenantDb } from "../src/db";
import { createTaskUpdateTool } from "../src/lib/agent-tools/task-update";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import * as taskService from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

// task_update's execute only touches db / broadcast / ids for a
// status+recurrence change — the rest of ToolDeps is cast-filled.
function makeDeps(
  db: TenantDb,
  taskId: string,
): ToolDeps {
  return {
    db,
    agentId: crypto.randomUUID(),
    agentTaskId: crypto.randomUUID(),
    taskId,
    userId: crypto.randomUUID(),
    userName: null,
    agentName: null,
    broadcast: async () => {},
  } as unknown as ToolDeps;
}

async function run(
  db: TenantDb,
  taskId: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tool = createTaskUpdateTool(makeDeps(db, taskId));
  // execute only reads `args`; the ToolExecutionOptions arg is unused.
  return (tool.execute as (a: unknown, o: unknown) => Promise<unknown>)(
    args,
    {},
  );
}

describe("task_update recurrence guard", () => {
  it("ignores a stray recurrence:null when marking a recurring task done", async () => {
    const { db } = await provisionTestUser();
    const task = await taskService.createTask(db, {
      title: "test2",
      status: "next",
      dueDate: new Date(Date.now() - 60 * 60 * 1000),
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    });

    // The exact call the model was making: done + a spurious recurrence:null.
    await run(db, task.id, { status: "done", recurrence: null });

    const after = (await taskService.getTask(db, task.id)) as {
      status: string;
      dueDate: string | Date | null;
      recurrence: { rule?: string } | null;
    };
    // Schedule survives, and the task rolls forward instead of terminating.
    expect(after.recurrence).not.toBeNull();
    expect(after.recurrence?.rule).toBe("interval");
    expect(after.status).toBe("next");
    expect(new Date(after.dueDate!).getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses to clear an existing recurrence (agents can't stop a repeat)", async () => {
    const { db } = await provisionTestUser();
    const task = await taskService.createTask(db, {
      title: "stop me",
      status: "next",
      dueDate: new Date(Date.now() + 60 * 60 * 1000),
      recurrence: { rule: "daily", strategy: "fluid" },
    });

    const result = await run(db, task.id, { recurrence: null });

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "recurrence_locked",
        message: expect.stringMatching(/recurrence/i),
      },
    });
    const after = (await taskService.getTask(db, task.id)) as {
      recurrence: { rule?: string } | null;
    };
    expect(after.recurrence).not.toBeNull(); // schedule preserved
    expect(after.recurrence?.rule).toBe("daily");
  });

  it("tells the agent a done-mark rolled the recurring task", async () => {
    const { db } = await provisionTestUser();
    const task = await taskService.createTask(db, {
      title: "hourly",
      status: "next",
      dueDate: new Date(Date.now() - 60 * 60 * 1000),
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    });

    const result = (await run(db, task.id, { status: "done" })) as {
      ok?: boolean;
      data?: {
        note?: string;
        task?: { status?: string };
      };
    };

    // The result must explain the roll so the agent doesn't retry.
    expect(result.ok).toBe(true);
    expect(result.data?.note ?? "").toMatch(/recurring|next|rolled|again/i);
    expect(result.data?.task?.status).toBe("next");
  });

  it("still lets an agent set a recurrence rule", async () => {
    const { db } = await provisionTestUser();
    const task = await taskService.createTask(db, {
      title: "make me repeat",
      status: "next",
      dueDate: new Date(Date.now() + 60 * 60 * 1000),
    });

    await run(db, task.id, { recurrence: { rule: "weekly" } });

    const after = (await taskService.getTask(db, task.id)) as {
      recurrence: { rule?: string } | null;
    };
    expect(after.recurrence?.rule).toBe("weekly");
  });

  it("can make another task recurring during a recurring task's run", async () => {
    const { db } = await provisionTestUser();
    const source = await taskService.createTask(db, {
      title: "daily coordinator",
      status: "next",
      recurrence: { rule: "daily", strategy: "fluid" },
    });
    const task = await taskService.createTask(db, {
      title: "one-off",
      status: "next",
    });

    const result = await run(
      db,
      source.id,
      { taskId: task.id, recurrence: { rule: "weekly" } },
    );

    expect(result).toMatchObject({
      ok: true,
      data: { task: { id: task.id } },
    });
    const after = (await taskService.getTask(db, task.id)) as {
      recurrence: unknown;
    };
    expect(after.recurrence).toMatchObject({ rule: "weekly" });
    expect(await taskService.getTask(db, source.id)).toMatchObject({
      recurrence: { rule: "daily" },
    });
  });
});
