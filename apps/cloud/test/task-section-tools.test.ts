import { describe, expect, it } from "vitest";
import { runEntityWrite, type TenantDb } from "../src/db";
import { projects, syncEntityChanges } from "../src/db/schema/tenant";
import { createProjectViewTool } from "../src/lib/agent-tools/project-view";
import { createSectionUpdateTool } from "../src/lib/agent-tools/section-update";
import { createTaskUpdateTool } from "../src/lib/agent-tools/task-update";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import { createSection, listProjectSections } from "../src/services/section";
import { createTask, getTask } from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

async function createProject(db: TenantDb, name: string) {
  const [project] = await runEntityWrite(db, {
    entity: "projects",
    statement: (tx) =>
      tx
        .insert(projects)
        .values({ id: crypto.randomUUID(), name })
        .returning({ id: projects.id }),
  });
  return project.id;
}

async function setup() {
  const { db, userId } = await provisionTestUser();
  const deps = {
    db,
    userId,
    agentId: crypto.randomUUID(),
    agentTaskId: crypto.randomUUID(),
    broadcast: async () => {},
  } as ToolDeps;
  return {
    db,
    projectView: createProjectViewTool(deps).execute!,
    sectionUpdate: createSectionUpdateTool(deps).execute!,
    taskUpdate: createTaskUpdateTool(deps).execute!,
  };
}

const options = { toolCallId: "section-test", messages: [] };

describe("GTD section tools", () => {
  it("creates one section for concurrent moves, lists it, and edits it in place", async () => {
    const { db, projectView, sectionUpdate, taskUpdate } = await setup();
    const projectId = await createProject(db, "Work");
    const first = await createTask(db, { title: "Inbox task" });
    const second = await createTask(db, { title: "Project task", projectId });

    const results = await Promise.all([
      taskUpdate(
        {
          taskId: first.id,
          projectId,
          sectionTitle: "  Planning  ",
          contexts: ["@computer"],
        },
        options,
      ),
      taskUpdate({ taskId: second.id, sectionTitle: "Planning" }, options),
    ]);
    const sections = await listProjectSections(db, projectId);
    expect(sections).toHaveLength(1);
    const [section] = sections;
    for (const result of results) {
      expect(result).toMatchObject({
        ok: true,
        data: { task: { sectionId: section.id } },
      });
    }
    expect(await getTask(db, first.id)).toMatchObject({
      projectId,
      sectionId: section.id,
      labels: [expect.objectContaining({ name: "@computer" })],
    });
    const changes = await db.select().from(syncEntityChanges);
    expect(changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entity: "sections",
          recordId: section.id,
          document: expect.objectContaining({ projectId, title: "Planning" }),
        }),
        expect.objectContaining({
          entity: "tasks",
          recordId: first.id,
          document: expect.objectContaining({ sectionId: section.id }),
        }),
      ]),
    );
    expect(await projectView({ projectId }, options)).toMatchObject({
      ok: true,
      data: { sections: [{ id: section.id, title: "Planning" }] },
    });

    expect(
      await sectionUpdate(
        {
          sectionId: section.id,
          title: " Review ",
          description: "Ready for review",
        },
        options,
      ),
    ).toMatchObject({
      ok: true,
      data: {
        section: { id: section.id, title: "Review", description: "Ready for review" },
      },
    });
    expect(await projectView({ projectId }, options)).toMatchObject({
      ok: true,
      data: { sections: [{ id: section.id, title: "Review" }] },
    });
    expect(await getTask(db, second.id)).toMatchObject({ sectionId: section.id });
  });

  it("rejects an invalid destination and clears the old section on project moves", async () => {
    const { db, taskUpdate } = await setup();
    const projectId = await createProject(db, "Source");
    const otherProjectId = await createProject(db, "Destination");
    const first = await createSection(db, { projectId, title: "First" });
    const other = await createSection(db, {
      projectId: otherProjectId,
      title: "Other",
    });
    const task = await createTask(db, {
      title: "Task",
      projectId,
      sectionId: first.id,
      priority: "low",
    });

    for (const sectionId of [crypto.randomUUID(), other.id]) {
      expect(
        await taskUpdate({ taskId: task.id, sectionId, priority: "high" }, options),
      ).toMatchObject({
        ok: false,
        error: { code: "section_not_found" },
      });
    }
    expect(await getTask(db, task.id)).toMatchObject({
      sectionId: first.id,
      priority: "low",
    });
    await expect(
      createTask(db, {
        title: "Misplaced",
        projectId: otherProjectId,
        sectionId: first.id,
      }),
    ).rejects.toMatchObject({ code: "section_not_found" });

    expect(
      await taskUpdate({ taskId: task.id, projectId: otherProjectId }, options),
    ).toMatchObject({ ok: true, data: { task: { sectionId: null } } });
    expect(
      await taskUpdate({ taskId: task.id, sectionId: other.id }, options),
    ).toMatchObject({ ok: true, data: { task: { sectionId: other.id } } });
    expect(
      await taskUpdate({ taskId: task.id, sectionId: null }, options),
    ).toMatchObject({ ok: true, data: { task: { sectionId: null } } });
    expect(await getTask(db, task.id)).toMatchObject({
      projectId: otherProjectId,
      sectionId: null,
    });
  });
});
