import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";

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

describe("hand-over run gate", () => {
  it("queue requires the server-side assignee to match", async () => {
    const db = await createUserDb();
    const liaoran = await insertAgent(db, "Liaoran");
    const task = await taskService.createTask(db, { title: "Mine" });

    const denied = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: liaoran,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBe("assignee_mismatch");
  });

  it("claim-then-queue (the /run handover shape) passes the gate", async () => {
    // The route writes the assignee authoritatively before queueing so
    // the gate never races the client's local-first sync push.
    const db = await createUserDb();
    const liaoran = await insertAgent(db, "Liaoran");
    const task = await taskService.createTask(db, { title: "Hand me over" });

    await taskService.updateTask(db, task.id, { assigneeId: liaoran });
    const queued = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: liaoran,
    });
    expect(queued.ok).toBe(true);

    if (queued.ok) {
      const [run] = await db
        .select({
          status: userSchema.agentTasks.status,
          agentId: userSchema.agentTasks.agentId,
        })
        .from(userSchema.agentTasks)
        .where(eq(userSchema.agentTasks.id, queued.taskId));
      expect(run).toMatchObject({ status: "pending", agentId: liaoran });
    }
  });
});
