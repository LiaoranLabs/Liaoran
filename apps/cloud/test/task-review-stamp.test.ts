import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { isAwaitingReviewTask } from "@liaoran/shared";

import * as userSchema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { postAgentComment } from "../src/lib/agent-comment";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import * as taskService from "../src/services/task";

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

async function readTaskRow(db: UserDb, id: string) {
  const [row] = await db
    .select()
    .from(userSchema.tasks)
    .where(eq(userSchema.tasks.id, id))
    .limit(1);
  return row;
}

describe("agent writes flag tasks for review", () => {
  it("createTask with actor=agent births the row awaiting review", async () => {
    const { db } = await createUserDb();
    const agentTaskId = crypto.randomUUID();

    const task = await taskService.createTask(
      db,
      { title: "agent-born" },
      { actor: "agent", agentTaskId },
    );

    const row = await readTaskRow(db, task.id);
    expect(row?.agentLastRunId).toBe(agentTaskId);
    expect(row?.agentLastTouchedAt).toBeTruthy();
    expect(
      isAwaitingReviewTask({
        agentLastRunId: row?.agentLastRunId,
        agentLastTouchedAt: row?.agentLastTouchedAt,
        agentReviewedAt: row?.agentReviewedAt,
      }),
    ).toBe(true);
  });

  it("createTask without agent actor does not stamp review state", async () => {
    const { db } = await createUserDb();

    const task = await taskService.createTask(db, { title: "human-born" });

    const row = await readTaskRow(db, task.id);
    expect(row?.agentLastRunId).toBeNull();
    expect(
      isAwaitingReviewTask({
        agentLastRunId: row?.agentLastRunId,
        agentLastTouchedAt: row?.agentLastTouchedAt,
        agentReviewedAt: row?.agentReviewedAt,
      }),
    ).toBe(false);
  });

  it("postAgentComment stamps the task and broadcasts task.updated", async () => {
    const { db, userId } = await createUserDb();
    const agentTaskId = crypto.randomUUID();
    const task = await taskService.createTask(db, { title: "commented" });

    const events: Array<Record<string, unknown>> = [];
    const result = await postAgentComment(
      db,
      {
        taskId: task.id,
        agentId: userId,
        agentTaskId,
        ownerUserId: userId,
        text: "agent says hi",
      },
      async (event) => {
        events.push(event);
      },
    );

    expect(result.ok).toBe(true);
    const row = await readTaskRow(db, task.id);
    expect(row?.agentLastRunId).toBe(agentTaskId);
    expect(
      isAwaitingReviewTask({
        agentLastRunId: row?.agentLastRunId,
        agentLastTouchedAt: row?.agentLastTouchedAt,
        agentReviewedAt: row?.agentReviewedAt,
      }),
    ).toBe(true);
    expect(events.some((event) => event.type === "task.updated")).toBe(true);
  });
});
