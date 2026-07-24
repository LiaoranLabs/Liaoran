import { env, runInDurableObject } from "cloudflare:test";
import {
  LOCAL_DB_SCHEMA_VERSION,
  type TaskSyncRow,
  type TaskTrigger,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";

import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import * as agentService from "../src/services/agent";
import { listComments } from "../src/services/comment";
import * as taskService from "../src/services/task";
import { executeEntityPush } from "../src/sync/user-data";

const NOW = "2035-06-01T00:00:00.000Z";

function taskSyncRow(
  id: string,
  overrides: Partial<TaskSyncRow> = {},
): TaskSyncRow {
  return {
    id,
    title: "Task",
    status: "inbox",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    timeEstimate: null,
    isFocusedToday: null,
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    trigger: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    rev: null,
    revBy: null,
    archivedAt: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function ruleRow(
  id: string,
  agentId: string,
  trigger: TaskTrigger,
  overrides: Partial<TaskSyncRow> = {},
): TaskSyncRow {
  return taskSyncRow(id, {
    title: "Automation rule",
    description: "Standing instructions for matched tasks.",
    status: "next",
    assigneeId: agentId,
    trigger: JSON.stringify(trigger),
    ...overrides,
  });
}

async function createUser() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager({ ...env, IS_DEV: "1" });
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Automation User",
  });
  const db = await getUserDb(userId, userData);
  const stub = env.UserData.get(env.UserData.idFromName(userId));
  const push = async (rows: readonly TaskSyncRow[]) => {
    const response = await stub.fetch("https://user-data.test/sync/push", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-liaoran-user-id": userId,
      },
      body: JSON.stringify({
        schemaVersion: LOCAL_DB_SCHEMA_VERSION,
        changes: rows.map((row) => ({ op: "put", entity: "tasks", row })),
      }),
    });
    expect(response.status).toBe(200);
  };
  // Re-runs the created-event evaluation deterministically. The push
  // already schedules it via waitUntil; the durable marker makes the
  // second invocation a no-op, so awaiting this settles the outcome
  // regardless of waitUntil timing.
  const evaluateCreated = (taskIds: readonly string[]) =>
    runInDurableObject(stub, (instance) =>
      (
        instance as unknown as {
          dispatchTaskCreatedAutomations(
            userId: string,
            taskIds: readonly string[],
          ): Promise<void>;
        }
      ).dispatchTaskCreatedAutomations(userId, taskIds),
    );
  const createAgent = (name: string) =>
    agentService.createAgent(db, {
      name,
      persona: "assistant",
      systemPrompt: "You process matched tasks.",
      tools: [],
    });
  return { createAgent, db, evaluateCreated, push, stub, userId };
}

describe("task.created automations", () => {
  it("reports a created task once and never on re-push", async () => {
    const { stub } = await createUser();
    const taskId = crypto.randomUUID();
    await runInDurableObject(stub, async (_instance, state) => {
      const first = await executeEntityPush({
        storage: state.storage,
        changes: [{ op: "put", entity: "tasks", row: taskSyncRow(taskId) }],
      });
      expect(first.createdTaskIds).toEqual([taskId]);
      const again = await executeEntityPush({
        storage: state.storage,
        changes: [
          {
            op: "put",
            entity: "tasks",
            row: taskSyncRow(taskId, { title: "Edited" }),
          },
        ],
      });
      expect(again.createdTaskIds).toEqual([]);
    });
  });

  it("hands a matching created task to the rule's agent", async () => {
    const { createAgent, db, evaluateCreated, push } = await createUser();
    const agent = await createAgent("Sorter");
    const ruleId = crypto.randomUUID();
    await push([
      ruleRow(ruleId, agent.id, {
        event: "task.created",
        condition: { status: "inbox", hasDueDate: false },
      }),
    ]);

    const taskId = crypto.randomUUID();
    await push([taskSyncRow(taskId, { title: "New capture" })]);
    await evaluateCreated([taskId]);

    const task = await taskService.getTask(db, taskId);
    // The claim (assignee handover) lands even though the run dispatch
    // itself declines in tests (no AI provider binding) — and the
    // decline is surfaced on the claimed task instead of dying silent.
    expect(task?.assigneeId).toBe(agent.id);
    expect(task?.status).toBe("blocked");
    expect(task?.blockerReason).toContain("could not start");
    const comments = await listComments(db, taskId);
    expect(comments).toHaveLength(1);
    expect(comments[0]?.userId).toBe(agent.id);
    // The rule task itself was never claimed by its own creation.
    const rule = await taskService.getTask(db, ruleId);
    expect(rule?.assigneeId).toBe(agent.id);
  });

  it("ignores non-matching, disabled, and unassigned rules", async () => {
    const { createAgent, db, evaluateCreated, push } = await createUser();
    const agent = await createAgent("Sorter");
    await push([
      // Condition mismatch: requires a project the task doesn't have.
      ruleRow(crypto.randomUUID(), agent.id, {
        event: "task.created",
        condition: { projectId: crypto.randomUUID() },
      }),
      // Disabled by status.
      ruleRow(
        crypto.randomUUID(),
        agent.id,
        { event: "task.created" },
        { status: "someday" },
      ),
      ruleRow(
        crypto.randomUUID(),
        agent.id,
        { event: "task.created" },
        { status: "done" },
      ),
      // No executor configured — inert by design.
      ruleRow(crypto.randomUUID(), agent.id, { event: "task.created" }, {
        assigneeId: null,
      }),
    ]);

    const taskId = crypto.randomUUID();
    await push([taskSyncRow(taskId)]);
    await evaluateCreated([taskId]);

    const task = await taskService.getTask(db, taskId);
    expect(task?.assigneeId).toBeNull();
  });

  it("never lets one rule claim another rule", async () => {
    const { createAgent, db, evaluateCreated, push } = await createUser();
    const catchAllAgent = await createAgent("CatchAll");
    const otherAgent = await createAgent("Other");
    await push([
      ruleRow(crypto.randomUUID(), catchAllAgent.id, {
        event: "task.created",
      }),
    ]);

    // A second rule arrives (e.g. imported): it holds a trigger, so the
    // catch-all must not claim it.
    const importedRuleId = crypto.randomUUID();
    await push([
      ruleRow(importedRuleId, otherAgent.id, {
        event: "task.created",
        condition: { status: "next" },
      }),
    ]);
    await evaluateCreated([importedRuleId]);

    const importedRule = await taskService.getTask(db, importedRuleId);
    expect(importedRule?.assigneeId).toBe(otherAgent.id);
  });

  it("does not fire for server-born tasks (agent tools, seeding)", async () => {
    const { createAgent, db, push } = await createUser();
    const agent = await createAgent("Sorter");
    await push([
      ruleRow(crypto.randomUUID(), agent.id, { event: "task.created" }),
    ]);

    // Service-path creation goes through entityBatch, which reports no
    // created ids — the recursion brake for agent-created tasks.
    const created = await taskService.createTask(db, {
      title: "Born on the server",
    });
    const task = await taskService.getTask(db, created.id);
    expect(task?.assigneeId).toBeNull();
  });
});
