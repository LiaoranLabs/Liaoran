import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import userDataSource from "../src/user-data.ts?raw";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import * as agentService from "../src/services/agent";
import * as commentService from "../src/services/comment";
import * as taskService from "../src/services/task";
import {
  listActiveTasksForTask,
  queueAgentTaskForTask,
} from "../src/services/task-workflow";

async function createUser() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager({ ...env, IS_DEV: "1" });
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Mention User",
  });
  const db = await getUserDb(userId, userData);
  return { db, userId };
}

async function waitForAssignee(
  db: Awaited<ReturnType<typeof createUser>>["db"],
  taskId: string,
  expected: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const task = (await taskService.getTask(db, taskId)) as {
      assigneeId?: string | null;
    } | null;
    if (task?.assigneeId === expected) return task.assigneeId;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const task = (await taskService.getTask(db, taskId)) as {
    assigneeId?: string | null;
  } | null;
  return task?.assigneeId ?? null;
}

describe("comment mention dispatch", () => {
  it("hands the task to the mentioned agent (assignee updated) even when dispatch declines", async () => {
    const { db, userId } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Butler",
      persona: "assistant",
      systemPrompt: "You are the butler.",
      tools: [],
    });
    const task = await taskService.createTask(db, { title: "Book venue" });

    // Owner-authored comment mentioning the agent by name. The write
    // lands through the DO entity choke point, which schedules the
    // mention scan; the test env has no AI provider so the run dispatch
    // itself declines, but the explicit hand-over (assignee) must land.
    await commentService.createComment(db, {
      taskId: task.id,
      userId,
      text: "@Butler please handle this",
    });

    await expect(waitForAssignee(db, task.id, agent.id)).resolves.toBe(
      agent.id,
    );
  });

  it("ignores comments not authored by the owner", async () => {
    const { db, userId } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Butler",
      persona: "assistant",
      systemPrompt: "You are the butler.",
      tools: [],
    });
    const task = await taskService.createTask(db, { title: "Book venue" });

    await commentService.createComment(db, {
      taskId: task.id,
      userId: agent.id,
      text: "@Butler please handle this",
    });

    // Give the (non-)scan a moment, then confirm nothing changed.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = (await taskService.getTask(db, task.id)) as {
      assigneeId?: string | null;
    } | null;
    expect(after?.assigneeId ?? null).toBeNull();
    void userId;
  });

  it("steers a comment into the assignee's active run instead of re-dispatching", async () => {
    const { db, userId } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Butler",
      persona: "assistant",
      systemPrompt: "You are the butler.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Long job",
      assigneeId: agent.id,
    });
    // Queue puts the (task, agent) row in "pending" — an ACTIVE status,
    // exactly the state a scheduled run holds while executing.
    const queued = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: agent.id,
    });
    expect(queued.ok).toBe(true);

    // Plain owner comment, no mention: with a live run this must take
    // the steer branch (queued into the run DO's conversation), not the
    // dispatch path — which would bounce off task_has_active_task.
    await commentService.createComment(db, {
      taskId: task.id,
      userId,
      text: "please also check the logs",
    });

    await new Promise((resolve) => setTimeout(resolve, 300));
    const rows = await listActiveTasksForTask(db, task.id);
    // Still exactly the one active row — the comment neither recycled
    // it nor created a second dispatch.
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(queued.ok ? queued.taskId : "");
    const after = (await taskService.getTask(db, task.id)) as {
      assigneeId?: string | null;
    } | null;
    expect(after?.assigneeId).toBe(agent.id);
  });

  it("keeps the mention scan off the sync push critical path", () => {
    const scanIndex = userDataSource.indexOf("dispatchMentionedAgents(userId,");
    const waitUntilIndex = userDataSource.lastIndexOf(
      "this.ctx.waitUntil(",
      scanIndex,
    );
    const reconcileIndex = userDataSource.indexOf(
      "await this.reconcileChangedTaskReminders(userId, execution.changed);",
    );
    expect(scanIndex).toBeGreaterThan(-1);
    expect(waitUntilIndex).toBeGreaterThan(reconcileIndex);
    // Dedupe anchor: a comment that already produced a run never fires again.
    expect(userDataSource).toContain(
      "SELECT id FROM agent_tasks WHERE trigger_comment_id = ?",
    );
  });
});
