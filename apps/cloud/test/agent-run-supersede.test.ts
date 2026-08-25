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
      kind: "task",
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
      kind: "task",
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

  it("resumes the exact parked question after task ownership changes", async () => {
    const db = await createUserDb();
    const askingAgent = await insertAgent(db, "Asking agent");
    const newOwner = await insertAgent(db, "New owner");
    const task = await taskService.createTask(db, {
      title: "Whose answer?",
      assigneeId: askingAgent,
    });
    const parked = await insertParkedRun(db, {
      taskId: task.id,
      agentId: askingAgent,
      kind: "task",
      status: "discussion",
    });
    await taskService.updateTask(db, task.id, { assigneeId: newOwner });
    await taskService.createTask(db, {
      title: "Unfinished child",
      parentTaskId: task.id,
    });
    const replyCommentId = crypto.randomUUID();

    const result = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: askingAgent,
      triggerCommentId: replyCommentId,
      resumeAgentTaskId: parked,
      resumeAgentTaskStartedAt: "2026-07-18T00:00:00.000Z",
    });
    expect(result).toEqual({ ok: true, taskId: parked });

    const [run] = await db
      .select({
        status: userSchema.agentTasks.status,
        triggerCommentId: userSchema.agentTasks.triggerCommentId,
      })
      .from(userSchema.agentTasks)
      .where(eq(userSchema.agentTasks.id, parked));
    expect(run?.status).toBe("pending");
    expect(run?.triggerCommentId).toBe(replyCommentId);

    const [storedTask] = await db
      .select({ assigneeId: userSchema.tasks.assigneeId })
      .from(userSchema.tasks)
      .where(eq(userSchema.tasks.id, task.id));
    expect(storedTask?.assigneeId).toBe(newOwner);
  });

  it("does not bypass ownership without an exact parked continuation", async () => {
    const db = await createUserDb();
    const askingAgent = await insertAgent(db, "Asking agent");
    const task = await taskService.createTask(db, { title: "Mine" });

    const result = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: askingAgent,
      triggerCommentId: crypto.randomUUID(),
      resumeAgentTaskId: crypto.randomUUID(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("task_not_discussable");
  });

  it("rejects a stale generation token for a later discussion turn", async () => {
    const db = await createUserDb();
    const askingAgent = await insertAgent(db, "Asking agent");
    const task = await taskService.createTask(db, {
      title: "Which turn?",
      assigneeId: askingAgent,
    });
    const parked = await insertParkedRun(db, {
      taskId: task.id,
      agentId: askingAgent,
      kind: "task",
      status: "discussion",
    });

    const result = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: askingAgent,
      triggerCommentId: crypto.randomUUID(),
      resumeAgentTaskId: parked,
      resumeAgentTaskStartedAt: "2026-07-17T00:00:00.000Z",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("task_not_discussable");

    const [run] = await db
      .select({ status: userSchema.agentTasks.status })
      .from(userSchema.agentTasks)
      .where(eq(userSchema.agentTasks.id, parked));
    expect(run?.status).toBe("discussion");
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
      kind: "task",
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
