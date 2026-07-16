import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, runEntityWrite } from "../src/lib/user-db";
import { createTask, updateTask } from "../src/services/task";

async function provisionedDbWithProject() {
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const db = await getUserDb(userId, userData);
  await runEntityWrite(db, {
    entity: "projects",
    statement: db
      .insert(schema.projects)
      .values({ id: projectId, name: "Status-neutral project" })
      .returning({ id: schema.projects.id }),
  });
  return { db, projectId };
}

describe("task project status contract", () => {
  it.each(["inbox", "next"] as const)(
    "keeps %s status when assigning and clearing a project",
    async (status) => {
      const { db, projectId } = await provisionedDbWithProject();
      const task = await createTask(db, {
        id: crypto.randomUUID(),
        title: `Keep ${status}`,
        status,
      });

      const updated = await updateTask(db, task.id, { projectId });

      expect(updated?.projectId).toBe(projectId);
      expect(updated?.status).toBe(status);

      const cleared = await updateTask(db, task.id, { projectId: null });

      expect(cleared?.projectId).toBeNull();
      expect(cleared?.status).toBe(status);
    },
  );
});
