import {
  seedModelPrice,
  clearModelPrices,
  cloudflareBinding,
} from "./ai-fixtures";
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getTenantDb } from "../src/db";
import { agentTasks } from "../src/db/schema/tenant";
import { provisionUser } from "../src/lib/provision";
import * as agentService from "../src/services/agent";
import { startAgentExecutionRun } from "../src/services/agent-dispatch";
import * as agentTaskService from "../src/services/agent-task";
import * as taskService from "../src/services/task";
import * as taskChangesService from "../src/services/task-changes";
import { listActiveTasksForTask } from "../src/services/task-workflow";

async function createUser() {
  const userId = crypto.randomUUID();
  const userData = { ...env, IS_DEV: "1" };
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Dispatch User",
  });
  const db = await getTenantDb(userId, userData);
  return { db, userId };
}

/** Override the agent DO hand-off; the default fails at the RPC boundary. */
function dispatchEnv(
  startTask: (input: unknown) => Promise<void> = async () => {
    throw new Error("DO hand-off exploded");
  },
) {
  return {
    ...env,
    AI_PROVIDER: JSON.stringify({
      normal: {
        provider: "openrouter",
        model: "server-model",
        baseUrl: "https://server-provider.example/v1",
        apiKey: "server-key",
      },
    }),

    LiaoranTaskAgent: {
      idFromName: (name: string) => name,
      get: () => ({
        __unsafe_ensureInitialized: async () => {},
        startTask,
      }),
    },
  } as unknown as Env;
}

describe("startAgentExecutionRun DO hand-off failure", () => {
  it("rejects unpriced Cloudflare models before queueing an agent run", async () => {
    await clearModelPrices();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("offline", { status: 503 }),
    );
    const { db, userId } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Butler",
      persona: "assistant",
      systemPrompt: "You are the butler.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Book venue",
      assigneeId: agent.id,
    });
    await expect(
      startAgentExecutionRun(
        {
          ...dispatchEnv(),
          AI_PROVIDER: JSON.stringify({
            normal: { ...cloudflareBinding, model: "unpriced-model" },
          }),
        },
        db,
        {
          userId,
          agentId: agent.id,
          taskId: task.id,
          brief: "Do the thing",
        },
      ),
    ).rejects.toMatchObject({
      code: "billing_config_invalid",
      details: { reason: "pricing_unavailable" },
    });
    expect(await db.select().from(agentTasks)).toHaveLength(0);
  });

  it("reclaims the queued row so the task's run slot frees up", async () => {
    const { db, userId } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Butler",
      persona: "assistant",
      systemPrompt: "You are the butler.",
      tools: [],
    });
    const task = await taskService.createTask(db, {
      title: "Book venue",
      assigneeId: agent.id,
    });

    const result = await startAgentExecutionRun(dispatchEnv(), db, {
      userId,
      agentId: agent.id,
      taskId: task.id,
      brief: "Do the thing",
    });

    expect(result).toEqual({
      ok: false,
      reason: "dispatch_failed",
      message: "Agent dispatch failed; try again",
    });

    // The pending row must not wedge the slot: it is terminal with the
    // failure recorded, and the task has no active run left.
    expect(await listActiveTasksForTask(db, task.id)).toEqual([]);

    const retry = await startAgentExecutionRun(dispatchEnv(), db, {
      userId,
      agentId: agent.id,
      taskId: task.id,
      brief: "Do the thing again",
    });
    // Reaching the DO boundary again (same injected failure) proves the
    // queue gate accepted the retry instead of declining on the wedged
    // first row.
    expect(retry).toMatchObject({ ok: false, reason: "dispatch_failed" });
  });

  it("failAgentTaskIfPending leaves non-pending rows alone", async () => {
    const { db } = await createUser();
    const agent = await agentService.createAgent(db, {
      name: "Butler",
      persona: "assistant",
      systemPrompt: "You are the butler.",
      tools: [],
    });
    const row = await agentTaskService.createAgentTask(db, {
      agentId: agent.id,
      kind: "task",
    });
    await agentTaskService.markAgentTaskRunning(db, row.id);

    expect(
      await agentTaskService.failAgentTaskIfPending(db, row.id, "late failure"),
    ).toBe(false);
    const after = await agentTaskService.getAgentTask(db, row.id);
    expect(after?.status).toBe("running");
    expect(after?.error).toBeNull();
  });
});

describe("startAgentExecutionRun task context", () => {
  it.each([
    "Check the current weather using the external weather source.",
    "Review new captures with task_changes and organize relevant tasks.",
  ])(
    "preserves the requested work without adding a workspace-change check: %s",
    async (brief) => {
      const { db, userId } = await createUser();
      const agent = await agentService.createAgent(db, {
        name: "Butler",
        persona: "assistant",
        systemPrompt: "Follow the current task's instructions.",
        tools: [],
      });
      const task = await taskService.createTask(db, {
        title: "Scheduled work",
        assigneeId: agent.id,
      });
      const changed = vi
        .spyOn(taskChangesService, "countHumanTaskChangesSinceCursor")
        .mockResolvedValue(7);
      const startTask = vi.fn().mockResolvedValue(undefined);

      expect(
        await startAgentExecutionRun(dispatchEnv(startTask), db, {
          userId,
          agentId: agent.id,
          taskId: task.id,
          brief,
          scheduledAutomation: true,
        }),
      ).toMatchObject({ ok: true });
      expect(startTask).toHaveBeenCalledWith(
        expect.objectContaining({ brief }),
      );
      expect(changed).not.toHaveBeenCalled();
    },
  );
});

beforeEach(async () => {
  await seedModelPrice("openrouter", "server-model", { input: 0, output: 0 });
});

afterEach(() => vi.restoreAllMocks());
