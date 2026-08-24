import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";

import * as userSchema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import * as agentTaskService from "../src/services/agent-task";
import * as taskService from "../src/services/task";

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

async function readAgentTask(db: UserDb, id: string) {
  const [row] = await db
    .select()
    .from(userSchema.agentTasks)
    .where(eq(userSchema.agentTasks.id, id))
    .limit(1);
  return row;
}

async function createTaskBackedRun(db: UserDb) {
  const agentId = crypto.randomUUID();
  const agentTaskId = crypto.randomUUID();
  const task = await taskService.createTask(db, {
    title: "Parent task",
    status: "next",
  });

  await db.insert(userSchema.agents).values({
    id: agentId,
    name: "Test Agent",
    description: null,
    botConfig: {},
    isBot: true,
    active: true,
  });
  await db.insert(userSchema.agentTasks).values({
    id: agentTaskId,
    agentId,
    taskId: task.id,
    kind: "task",
    status: "running",
    startedAt: "2026-06-12T02:30:24.556Z",
  });

  return { agentTaskId, taskId: task.id };
}

describe("agent task lifecycle", () => {
  it("preserves an existing summary when completion has no new summary", async () => {
    const db = await createUserDb();
    const agentId = crypto.randomUUID();
    const agentTaskId = crypto.randomUUID();

    await db.insert(userSchema.agents).values({
      id: agentId,
      name: "Test Agent",
      description: null,
      botConfig: {},
      isBot: true,
      active: true,
    });
    await db.insert(userSchema.agentTasks).values({
      id: agentTaskId,
      agentId,
      taskId: null,
      kind: "gtd-inbox",
      status: "running",
      summary: "existing result",
      startedAt: "2026-06-12T02:30:24.556Z",
    });

    await agentTaskService.completeAgentTask(db, agentTaskId, {});

    const row = await readAgentTask(db, agentTaskId);
    expect(row?.status).toBe("completed");
    expect(row?.summary).toBe("existing result");
    expect(row?.completedAt).toBeTruthy();
  });

  it("stamps the parent task for review on completion by default", async () => {
    const db = await createUserDb();
    const { agentTaskId, taskId } = await createTaskBackedRun(db);

    await agentTaskService.completeAgentTask(db, agentTaskId);

    const parent = await taskService.getTask(db, taskId);
    expect(parent?.agentLastRunId).toBe(agentTaskId);
    expect(parent?.agentLastTouchedAt).toBeTruthy();
  });

  it("can quietly complete without stamping the parent task for review", async () => {
    const db = await createUserDb();
    const { agentTaskId, taskId } = await createTaskBackedRun(db);

    const completed = await agentTaskService.completeAgentTask(
      db,
      agentTaskId,
      undefined,
      {
        stampParentForReview: false,
        expectedStatus: "running",
      },
    );

    expect(completed).toBe(true);
    const run = await readAgentTask(db, agentTaskId);
    expect(run?.status).toBe("completed");
    expect(run?.completedAt).toBeTruthy();

    const parent = await taskService.getTask(db, taskId);
    expect(parent?.agentLastRunId).toBeNull();
    expect(parent?.agentLastTouchedAt).toBeNull();
  });

  it("does not complete a run that was concurrently stopped", async () => {
    const db = await createUserDb();
    const { agentTaskId, taskId } = await createTaskBackedRun(db);
    await agentTaskService.stopAgentTask(db, agentTaskId);
    const stopped = await readAgentTask(db, agentTaskId);

    const completed = await agentTaskService.completeAgentTask(
      db,
      agentTaskId,
      { summary: "Finished after the user stopped the run." },
      { expectedStatus: "running" },
    );

    expect(completed).toBe(false);
    const run = await readAgentTask(db, agentTaskId);
    expect(run?.status).toBe("stopped");
    expect(run?.summary).not.toBe("Finished after the user stopped the run.");
    expect(run?.completedAt).toBe(stopped?.completedAt);
    expect(run?.turnCount).toBe(stopped?.turnCount);

    const parent = await taskService.getTask(db, taskId);
    expect(parent?.agentLastRunId).toBe(agentTaskId);
  });
});
