import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, runEntityWrite } from "../src/lib/user-db";
import {
  archiveSection,
  createSection,
  unarchiveSection,
} from "../src/services/section";

async function provisionDb() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const db = await getUserDb(userId, userData);
  const projectId = crypto.randomUUID();
  await runEntityWrite(db, {
    entity: "projects",
    statement: db
      .insert(schema.projects)
      .values({ id: projectId, name: "OpLog Project" })
      .returning({ id: schema.projects.id }),
  });
  return { db, projectId };
}

describe("section service oplog compatibility", () => {
  it("creates a section with the op-provided id", async () => {
    const { db, projectId } = await provisionDb();
    const sectionId = crypto.randomUUID();

    const row = await createSection(db, {
      id: sectionId,
      projectId,
      title: "Inbox",
      description: null,
      orderNum: 1,
    });

    expect(row.id).toBe(sectionId);
    expect(row.projectId).toBe(projectId);
    expect(row.title).toBe("Inbox");
  });

  it("archives with the op timestamp and returns the updated row", async () => {
    const { db, projectId } = await provisionDb();
    const section = await createSection(db, {
      id: crypto.randomUUID(),
      projectId,
      title: "Archive target",
    });
    const taskId = crypto.randomUUID();
    await runEntityWrite(db, {
      entity: "tasks",
      statement: db
        .insert(schema.tasks)
        .values({
          id: taskId,
          title: "Task in section",
          status: "next",
          projectId,
          sectionId: section.id,
        })
        .returning({ id: schema.tasks.id }),
    });

    const archivedAt = "2026-06-28T00:03:00.000Z";
    const row = await archiveSection(db, section.id, archivedAt);

    expect(row?.id).toBe(section.id);
    expect(row?.archivedAt).toBe(archivedAt);

    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId));
    expect(task?.status).toBe("archived");
    expect(task?.archivedAt).toBe(archivedAt);
  });

  it("unarchives with the op timestamp and returns the updated row", async () => {
    const { db, projectId } = await provisionDb();
    const section = await createSection(db, {
      id: crypto.randomUUID(),
      projectId,
      title: "Unarchive target",
    });
    const archivedAt = "2026-06-28T00:04:00.000Z";
    await archiveSection(db, section.id, archivedAt);

    const updatedAt = "2026-06-28T00:05:00.000Z";
    const row = await unarchiveSection(db, section.id, updatedAt);

    expect(row?.id).toBe(section.id);
    expect(row?.archivedAt).toBeNull();
    expect(row?.updatedAt).toBe(updatedAt);
  });
});
