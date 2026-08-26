import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { getProvisionedLiaoran } from "./user-fixture";

import * as userSchema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import * as taskService from "../src/services/task";
import { queueAgentTaskForTask } from "../src/services/task-workflow";

async function createUserDb(): Promise<{ db: UserDb; userId: string }> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return { db: await getUserDb(userId, userData), userId };
}

async function getLiaoranId(db: UserDb): Promise<string> {
  return (await getProvisionedLiaoran(db)).id;
}

describe("hand-over run gate", () => {
  it("queue requires the server-side assignee to match", async () => {
    const { db } = await createUserDb();
    const liaoran = await getLiaoranId(db);
    const task = await taskService.createTask(db, { title: "Mine" });

    const denied = await queueAgentTaskForTask(db, {
      taskId: task.id,
      agentId: liaoran,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBe("assignee_mismatch");
  });

  it("claim-then-queue (the /run handover shape) passes the gate", async () => {
    const { db } = await createUserDb();
    const liaoran = await getLiaoranId(db);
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

  it.each(["unassigned", "human"] as const)(
    "runs from a human comment on a %s task without changing ownership",
    async (ownership) => {
      const { db, userId } = await createUserDb();
      const liaoran = await getLiaoranId(db);
      const assigneeId = ownership === "human" ? userId : null;
      const task = await taskService.createTask(db, {
        title: "Help me here",
        assigneeId,
      });

      const queued = await queueAgentTaskForTask(db, {
        taskId: task.id,
        agentId: liaoran,
        triggerCommentId: crypto.randomUUID(),
      });
      expect(queued.ok).toBe(true);

      const stored = await taskService.getTask(db, task.id);
      expect(stored?.assigneeId ?? null).toBe(assigneeId);
    },
  );
});
