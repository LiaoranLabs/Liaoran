import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";

import * as userSchema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import * as agentTaskService from "../src/services/agent-task";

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

  it("startTask dispatches through the durable submission ledger", async () => {
    const source = await import("../src/agent/liaoran-task-agent.ts?raw");
    const code = String(source.default);

    // Durable acceptance with an idempotency key: a retried startTask
    // RPC must return the existing submission, not double-run the brief.
    expect(code).toMatch(
      /submitMessages\([\s\S]*idempotencyKey: `start-task:\$\{meta\.agentTaskId\}`/,
    );
    // Turn-abort errors must still stamp the D1 row failed.
    expect(code).toMatch(
      /onChatError\([\s\S]*failStartTaskIfStillActive/,
    );
  });
});
