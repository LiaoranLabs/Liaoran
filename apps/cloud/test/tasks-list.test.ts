import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { runEntityWrite, type TenantDb } from "../src/db";
import * as schema from "../src/db/schema/tenant";
import { createTasksListTool } from "../src/lib/agent-tools/tasks-list";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import * as taskService from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

function makeDeps(db: TenantDb): ToolDeps {
  return {
    db,
    agentId: crypto.randomUUID(),
    agentTaskId: crypto.randomUUID(),
    userId: crypto.randomUUID(),
    userName: null,
    agentName: null,
    broadcast: async () => {},
  } as unknown as ToolDeps;
}

async function run(
  db: TenantDb,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tasksList = createTasksListTool(makeDeps(db));
  return (
    tasksList.execute as (input: unknown, options: unknown) => Promise<unknown>
  )(args, {});
}

describe("tasks_list", () => {
  it("returns assignee ids and applies the limit after newest-first ordering", async () => {
    const { db } = await provisionTestUser();
    const assigneeId = crypto.randomUUID();
    const oldest = await taskService.createTask(db, {
      title: "Old capture",
      assigneeId,
    });
    const newest = await taskService.createTask(db, {
      title: "New capture",
      assigneeId,
    });
    const middle = await taskService.createTask(db, {
      title: "Middle capture",
      assigneeId,
    });

    const timestamps = new Map([
      [oldest.id, "2026-08-20T01:00:00.000Z"],
      [middle.id, "2026-08-21T01:00:00.000Z"],
      [newest.id, "2026-08-22T01:00:00.000Z"],
    ]);
    for (const [id, updatedAt] of timestamps) {
      await runEntityWrite(db, {
        entity: "tasks",
        statement: (tx) =>
          tx
            .update(schema.tasks)
            .set({ updatedAt })
            .where(eq(schema.tasks.id, id))
            .returning({ id: schema.tasks.id }),
      });
    }

    const result = (await run(db, { assigneeId, limit: 2 })) as {
      ok: boolean;
      data: {
        total: number;
        tasks: Array<{ id: string; assigneeId: string | null }>;
      };
    };

    expect(result.ok).toBe(true);
    expect(result.data.total).toBe(3);
    expect(result.data.tasks).toEqual([
      expect.objectContaining({ id: newest.id, assigneeId }),
      expect.objectContaining({ id: middle.id, assigneeId }),
    ]);
  });
});
