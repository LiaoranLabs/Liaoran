import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { eq, inArray } from "drizzle-orm";

import * as userSchema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import * as taskService from "../src/services/task";
import { queueAgentTaskForTask } from "../src/services/task-workflow";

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

async function insertAgent(db: UserDb, name: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(userSchema.agents).values({
    id,
    name,
    botConfig: { persona: "assistant" },
  });
  return id;
}

async function insertParkedRun(
  db: UserDb,
  params: {
    taskId: string;
    agentId: string;
    kind: string;
    status: "discussion" | "awaiting_approval";
  },
): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(userSchema.agentTasks).values({
    id,
    agentId: params.agentId,
    taskId: params.taskId,
    kind: params.kind,
    status: params.status,
    startedAt: "2026-07-18T00:00:00.000Z",
  });
  return id;
}

describe("superseding run lifecycle", () => {
  it("closes parked runs of other agent/kind pairs when a new run queues", async () => {
    const db = await createUserDb();
    const liaoran = await insertAgent(db, "Liaoran");
    const developer = await insertAgent(db, "Developer");
    const task = await taskService.createTask(db, {
      title: "Counter",
      assigneeId: liaoran,
    });

    // The zombie pile from the report: parked discussion runs across
    // agents and kinds, all claiming "waiting on you" forever.
    const triageRun = await insertParkedRun(db, {
      taskId: task.id,
      agentId: liaoran,
      kind: "gtd-task-triage",
      status: "discussion",
    });
    const developerRun = await insertParkedRun(db, {
      taskId: task.id,
      agentId: developer,
      kind: "execution",
      status: "awaiting_approval",
    });

    const result = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: liaoran,
    });
    expect(result.ok).toBe(true);

    const rows = await db
      .select({
        id: userSchema.agentTasks.id,
        status: userSchema.agentTasks.status,
        error: userSchema.agentTasks.error,
      })
      .from(userSchema.agentTasks)
      .where(inArray(userSchema.agentTasks.id, [triageRun, developerRun]));
    for (const row of rows) {
      expect(row.status).toBe("stopped");
      expect(row.error).toBe("superseded");
    }
  });

  it("recycles the same-pair parked run instead of superseding it", async () => {
    const db = await createUserDb();
    const liaoran = await insertAgent(db, "Liaoran");
    const task = await taskService.createTask(db, {
      title: "Counter",
      assigneeId: liaoran,
    });
    const parked = await insertParkedRun(db, {
      taskId: task.id,
      agentId: liaoran,
      kind: "execution",
      status: "discussion",
    });

    const result = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: liaoran,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The parked row is the recycled row — re-pended, not stopped.
    expect(result.taskId).toBe(parked);
    const [row] = await db
      .select({ status: userSchema.agentTasks.status })
      .from(userSchema.agentTasks)
      .where(eq(userSchema.agentTasks.id, parked));
    expect(row?.status).toBe("pending");
  });

  it("still declines while a run is genuinely pending or running", async () => {
    const db = await createUserDb();
    const liaoran = await insertAgent(db, "Liaoran");
    const developer = await insertAgent(db, "Developer");
    const task = await taskService.createTask(db, {
      title: "Counter",
      assigneeId: liaoran,
    });
    await db.insert(userSchema.agentTasks).values({
      id: crypto.randomUUID(),
      agentId: developer,
      taskId: task.id,
      kind: "execution",
      status: "running",
      startedAt: "2026-07-18T00:00:00.000Z",
    });

    const result = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: liaoran,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("task_has_active_task");
  });
});
