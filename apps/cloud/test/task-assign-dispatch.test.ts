import { env as testEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createGlobalDb, createTenantDb } from "../src/db";
import { PostgresStore } from "../src/db/postgres";
import * as globalSchema from "../src/db/schema/global";
import * as schema from "../src/db/schema/tenant";
import { createTaskAssignTool } from "../src/lib/agent-tools/task-assign";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import { createTaskDispatcher } from "../src/services/agent-dispatch";
import { markAgentTaskRunning } from "../src/services/agent-task";
import { createTask } from "../src/services/task";

const runtime = {
  startTask: vi.fn(),
  lookupError: null as Error | null,
};
const LiaoranTaskAgent = {
  idFromName: (name: string) => name,
  get: () => {
    if (runtime.lookupError) throw runtime.lookupError;
    return { __unsafe_ensureInitialized: async () => {}, startTask: runtime.startTask };
  },
};

beforeEach(() => {
  runtime.lookupError = null;
  runtime.startTask.mockReset().mockResolvedValue({ accepted: true });
});

async function fixture(credits = 1) {
  const userId = crypto.randomUUID();
  const postgres = testEnv.HYPERDRIVE;
  const now = new Date();
  await createGlobalDb(postgres).insert(globalSchema.user).values({
    id: userId, name: "Dispatch test", email: `${userId}@test.local`, createdAt: now, updatedAt: now,
  });
  const db = createTenantDb(new PostgresStore(postgres, userId), async () => {});
  const agentId = crypto.randomUUID();
  await db.insert(schema.agents).values({ id: agentId, name: "Agent", botConfig: JSON.stringify({ systemPrompt: "Do the work" }) });
  const task = await createTask(db, { title: "Execute child task", assigneeId: agentId, projectId: "project" });
  const quota = {
    aiCredits: credits, maxFileBytes: "1MB", maxTasks: 100, maxProjects: 10,
    agentAutoRunsPerDay: 100, skills: true, mcpAccess: true, codeExecution: true,
    webAccess: true, customAgents: true, sandbox: true,
  };
  const env = {
    HYPERDRIVE: postgres,
    AI_PROVIDER: JSON.stringify({ low: { provider: "openrouter", model: "test", apiKey: "test" } }),
    BILLING_PLAN_QUOTAS_JSON: { free: quota, pro: quota, max: quota },
    AI_CREDIT_RULES_JSON: { costMultiplier: 1.2, minimumUsdPerRun: 0, roundingDecimalPlaces: 6 },
    LiaoranTaskAgent,
  } as unknown as Env;
  const deps = {
    db, userId, agentId, agentTaskId: "source-run", taskId: "source-task",
    dispatchTask: createTaskDispatcher(env, db, { userId, agentId, responseLanguage: "zh-CN" }),
  } as ToolDeps;
  const execute = (note?: string, overrides: Partial<ToolDeps> = {}) =>
    createTaskAssignTool({ ...deps, ...overrides }).execute!(
      { taskId: task.id, ...(note ? { triggerComment: note } : {}) },
      { toolCallId: crypto.randomUUID(), messages: [] },
    );
  const runs = () => db.select().from(schema.agentTasks);
  return { db, task, deps, userId, agentId, execute, runs };
}

describe("task_assign execution dispatch", () => {
  it("starts the runtime with the target task, actor and assignment context", async () => {
    const f = await fixture();
    runtime.startTask.mockImplementation(async ({ agentTaskId }: { agentTaskId: string }) => {
      await markAgentTaskRunning(f.db, agentTaskId);
      return { accepted: true };
    });
    const result = await f.execute("Build and deploy the existing scaffold");
    const [run] = await f.runs();
    expect(result).toMatchObject({ ok: true, data: { kind: "task_assign", taskId: f.task.id, agentId: f.agentId, agentTaskId: run.id } });
    expect(runtime.startTask).toHaveBeenCalledOnce();
    expect(runtime.startTask).toHaveBeenCalledWith(expect.objectContaining({
      userId: f.userId, agentId: f.agentId, taskId: f.task.id, agentTaskId: run.id,
      provider: "openrouter", model: "test", responseLanguage: "zh-CN",
      brief: expect.stringContaining("Build and deploy the existing scaffold"),
    }));
    expect(run.status).toBe("running");
    expect(run.startedAt).toBeTruthy();
  });

  it.each(["lookup", "submission"])("releases a pending run after %s failure and permits retry", async (stage) => {
    const f = await fixture();
    if (stage === "lookup") runtime.lookupError = new Error("lookup failed");
    else runtime.startTask.mockRejectedValueOnce(new Error("submission failed"));
    expect(await f.execute()).toMatchObject({ ok: false, error: { code: "dispatch_failed" } });
    const [failed] = await f.runs();
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("Agent dispatch failed:");
    runtime.lookupError = null;
    expect(await f.execute()).toMatchObject({ ok: true, data: { agentTaskId: failed.id } });
    expect(await f.runs()).toHaveLength(1);
  });

  it("does not create a phantom queued run when Credits are exhausted", async () => {
    const f = await fixture(0);
    await expect(f.execute()).rejects.toMatchObject({ code: "ai_credits_exhausted" });
    expect(await f.runs()).toEqual([]);
    expect(runtime.startTask).not.toHaveBeenCalled();
  });

  it("rejects another agent's task without starting it", async () => {
    const f = await fixture();
    expect(await f.execute(undefined, { agentId: "different-agent" })).toMatchObject({ ok: false, error: { code: "assignee_mismatch" } });
    expect(await f.runs()).toEqual([]);
    expect(runtime.startTask).not.toHaveBeenCalled();
  });

  it("dispatches another recurring task from a recurring task's run", async () => {
    const f = await fixture();
    const source = await createTask(f.db, {
      title: "Daily coordinator", assigneeId: f.agentId, projectId: "project",
      recurrence: { rule: "daily", strategy: "fluid" },
    });
    const recurring = await createTask(f.db, {
      title: "Other schedule", assigneeId: f.agentId, projectId: "project",
      recurrence: { rule: "daily", strategy: "fluid" },
    });
    const result = await createTaskAssignTool({ ...f.deps, taskId: source.id }).execute!({ taskId: recurring.id }, { toolCallId: "recurring-dispatch", messages: [] });
    expect(result).toMatchObject({ ok: true, data: { taskId: recurring.id } });
    const runs = await f.runs();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ taskId: recurring.id });
    expect(runtime.startTask).toHaveBeenCalledOnce();
    expect(runtime.startTask).toHaveBeenCalledWith(expect.objectContaining({
      taskId: recurring.id,
    }));
  });

  it("dispatches a task with unfinished subtasks", async () => {
    const f = await fixture();
    await createTask(f.db, { title: "Unfinished child", parentTaskId: f.task.id });
    expect(await f.execute()).toMatchObject({ ok: true, data: { taskId: f.task.id } });
    expect(await f.runs()).toHaveLength(1);
    expect(runtime.startTask).toHaveBeenCalledOnce();
  });

  it("keeps only one active run when two callers dispatch the same task concurrently", async () => {
    const f = await fixture();
    const results = await Promise.all([f.execute(), f.execute()]);
    expect(results.filter((result) => (result as { ok: boolean }).ok)).toHaveLength(1);
    expect(runtime.startTask).toHaveBeenCalledOnce();
    expect(await f.runs()).toHaveLength(1);
  });

  it("retains the task's schedule when an immediate run is dispatched", async () => {
    const f = await fixture();
    const before = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, f.task.id));
    await f.execute();
    const after = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, f.task.id));
    expect(after).toEqual(before);
  });
});
