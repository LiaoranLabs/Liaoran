import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as userSchema from "../src/db/schema/tenant";

import { getTenantDb, type TenantDb } from "../src/db";
import { recordAiUsage } from "../src/lib/billing/ai-usage";
import { provisionUser } from "../src/lib/provision";
import * as agentTaskService from "../src/services/agent-task";
import * as agentService from "../src/services/agent";
import { queueAgentTaskForTask } from "../src/services/task-workflow";
import * as taskService from "../src/services/task";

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

async function readAgentTask(db: TenantDb, id: string) {
  const [row] = await db
    .select()
    .from(userSchema.agentTasks)
    .where(eq(userSchema.agentTasks.id, id))
    .limit(1);
  return row;
}

async function createTaskBackedRun(db: TenantDb) {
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
  it("soft-deletes a run, preserves its usage, and queues a new run instead of reviving it", async () => {
    const db = await createTenantDbFixture();
    const { agentTaskId, taskId } = await createTaskBackedRun(db);
    await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: {
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 0,
        cost: 0.01,
        pricing: {
          provider: "provider",
          model: "model",
          source: "cloudflare",
          version: "version",
          status: "calculated",
          totalUsd: 0.01,
        },
      },
    });
    await agentTaskService.completeAgentTask(db, agentTaskId, {
      summary: "Kept summary",
      logs: { result: "Kept history" },
    });
    const before = await readAgentTask(db, agentTaskId);
    const details = await db.select().from(userSchema.aiUsageCosts);

    expect(await agentTaskService.deleteAgentTask(db, agentTaskId)).toBe(true);
    const deleted = await readAgentTask(db, agentTaskId);
    expect(deleted).toEqual({ ...before, deletedAt: expect.any(String) });
    expect(await db.select().from(userSchema.aiUsageCosts)).toEqual(details);
    expect(await agentTaskService.getAgentTask(db, agentTaskId)).toBeNull();
    expect(await agentService.listTasksForCard(db, taskId)).toEqual([]);
    expect(await agentService.listTasksForAgent(db, before.agentId)).toEqual(
      [],
    );
    expect(await agentService.countTasksForAgent(db, before.agentId)).toBe(0);
    expect(
      await agentService.listTasksForAgentIds(db, [before.agentId]),
    ).toEqual([]);
    expect(
      await agentTaskService.markAgentTaskRunning(db, agentTaskId),
    ).toBeNull();
    expect(
      await agentTaskService.markAgentTaskDiscussing(db, agentTaskId),
    ).toBeNull();
    expect(await agentTaskService.completeAgentTask(db, agentTaskId)).toBe(
      false,
    );

    const queued = await queueAgentTaskForTask(db, {
      taskId,
      agentId: before.agentId,
      triggerCommentId: "new-comment",
    });
    expect(queued.ok).toBe(true);
    if (!queued.ok) throw new Error(queued.message);
    expect(queued.taskId).not.toBe(agentTaskId);
    expect(await readAgentTask(db, agentTaskId)).toEqual(deleted);
  });

  it("requires stopping an active run before deletion and preserves the first deletion time", async () => {
    const db = await createTenantDbFixture();
    const { agentTaskId } = await createTaskBackedRun(db);
    expect(await agentTaskService.deleteAgentTask(db, agentTaskId)).toBe(false);
    await agentTaskService.stopAgentTask(db, agentTaskId);
    expect(await agentTaskService.deleteAgentTask(db, agentTaskId)).toBe(true);
    const deleted = await readAgentTask(db, agentTaskId);
    expect(await agentTaskService.deleteAgentTask(db, agentTaskId)).toBe(false);
    expect(await readAgentTask(db, agentTaskId)).toEqual(deleted);
  });

  it("preserves an existing summary when completion has no new summary", async () => {
    const db = await createTenantDbFixture();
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
    const db = await createTenantDbFixture();
    const { agentTaskId, taskId } = await createTaskBackedRun(db);

    await agentTaskService.completeAgentTask(db, agentTaskId);

    const parent = await taskService.getTask(db, taskId);
    expect(parent?.agentLastRunId).toBe(agentTaskId);
    expect(parent?.agentLastTouchedAt).toBeTruthy();
  });

  it("can quietly complete without stamping the parent task for review", async () => {
    const db = await createTenantDbFixture();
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
    const db = await createTenantDbFixture();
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
