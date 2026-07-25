import { describe, expect, it } from "vitest";

import { createTaskUpdateTool } from "../src/lib/agent-tools/task-update";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import type { UserDb } from "../src/lib/user-db";
import * as taskService from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

// task_update's execute only touches db / broadcast / ids for a
// status+recurrence change — the rest of ToolDeps is cast-filled.
function makeDeps(db: UserDb, taskId: string): ToolDeps {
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
  db: UserDb,
  taskId: string,
  args: Record<string, unknown>,
): Promise<void> {
  const tool = createTaskUpdateTool(makeDeps(db, taskId));
  // execute only reads `args`; the ToolExecutionOptions arg is unused.
  await (tool.execute as (a: unknown, o: unknown) => Promise<unknown>)(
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

  it("still clears recurrence on a non-done update", async () => {
    const { db } = await provisionTestUser();
    const task = await taskService.createTask(db, {
      title: "stop me",
      status: "next",
      dueDate: new Date(Date.now() + 60 * 60 * 1000),
      recurrence: { rule: "daily", strategy: "fluid" },
    });

    await run(db, task.id, { recurrence: null });

    const after = (await taskService.getTask(db, task.id)) as {
      recurrence: unknown;
    };
    expect(after.recurrence).toBeNull();
  });
});
