import { describe, expect, it } from "vitest";
import { runEntityWrite, type TenantDb } from "../src/db";
import { projects, syncEntityChanges } from "../src/db/schema/tenant";
import { createProjectViewTool } from "../src/lib/agent-tools/project-view";
import { createSectionUpdateTool } from "../src/lib/agent-tools/section-update";
import { createTaskUpdateTool } from "../src/lib/agent-tools/task-update";
import { createTaskViewTool } from "../src/lib/agent-tools/task-view";
import { createTasksListTool } from "../src/lib/agent-tools/tasks-list";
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
    taskView: createTaskViewTool(deps).execute!,
    tasksList: createTasksListTool(deps).execute!,
  };
}

const options = { toolCallId: "section-test", messages: [] };

describe("GTD section tools", () => {
  it("creates one section for concurrent moves, lists it, and edits it in place", async () => {
    const { db, projectView, sectionUpdate, taskUpdate, taskView, tasksList } =
      await setup();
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
    expect(
      await projectView({ projectId, taskPreviewLimit: 10 }, options),
    ).toMatchObject({
      ok: true,
      data: {
        sections: [{ id: section.id, title: "Planning" }],
        openPreview: expect.arrayContaining([
          expect.objectContaining({ id: first.id, sectionId: section.id }),
        ]),
      },
    });
    expect(await taskView({ taskId: first.id }, options)).toMatchObject({
      ok: true,
      data: { task: { id: first.id, sectionId: section.id } },
    });
    expect(await tasksList({ projectId }, options)).toMatchObject({
      ok: true,
      data: {
        tasks: expect.arrayContaining([
          expect.objectContaining({ id: first.id, sectionId: section.id }),
          expect.objectContaining({ id: second.id, sectionId: section.id }),
        ]),
      },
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

    await createSection(db, { projectId, title: "Later", orderNum: 20 });
    await createSection(db, { projectId, title: "First", orderNum: 10 });
    const preview = await projectView({ projectId, taskPreviewLimit: 1 }, options);
    expect(preview).toMatchObject({
      ok: true,
      data: {
        sections: [{ title: "First" }, { title: "Later" }, { title: "Review" }],
      },
    });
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

  it("prioritizes unfinished tasks in section previews and filters the full task list", async () => {
    const { db, projectView, tasksList } = await setup();
    const projectId = await createProject(db, "Board");
    const [review, other, empty] = await Promise.all([
      createSection(db, { projectId, title: "Review", orderNum: 10 }),
      createSection(db, { projectId, title: "Other", orderNum: 20 }),
      createSection(db, { projectId, title: "Empty", orderNum: 30 }),
    ]);
    await createTask(db, {
      title: "Archived review",
      projectId,
      sectionId: review.id,
      status: "archived",
    });
    await createTask(db, {
      title: "Completed review",
      projectId,
      sectionId: review.id,
      status: "done",
    });
    const assigned = await createTask(db, {
      title: "Assigned review",
      projectId,
      sectionId: review.id,
      status: "next",
      assigneeId: db.userId,
    });
    await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        createTask(db, {
          title: `Review task ${index + 1}`,
          projectId,
          sectionId: review.id,
          status: "next",
        }),
      ),
    );
    const archivedOther = await createTask(db, {
      title: "Archived elsewhere",
      projectId,
      sectionId: other.id,
      status: "archived",
    });
    const doneOther = await createTask(db, {
      title: "Completed elsewhere",
      projectId,
      sectionId: other.id,
      status: "done",
    });
    const openOther = await createTask(db, {
      title: "Assigned elsewhere",
      projectId,
      sectionId: other.id,
      status: "next",
      assigneeId: db.userId,
    });
    const unsorted = await createTask(db, { title: "Unsorted task", projectId });

    expect(
      await projectView({ projectId, taskPreviewLimit: 10 }, options),
    ).toMatchObject({
      ok: true,
      data: {
        counts: { total: 11 },
        sections: [
          {
            id: review.id,
            taskCount: 7,
            tasks: Array.from({ length: 5 }, () =>
              expect.objectContaining({ sectionId: review.id, status: "next" }),
            ),
          },
          {
            id: other.id,
            taskCount: 3,
            tasks: [
              { id: openOther.id },
              { id: doneOther.id },
              { id: archivedOther.id },
            ],
          },
          { id: empty.id, taskCount: 0, tasks: [] },
        ],
      },
    });
    expect(
      await projectView({ projectId, taskPreviewLimit: 0 }, options),
    ).toMatchObject({
      ok: true,
      data: {
        sections: [
          { id: review.id, taskCount: 7, tasks: [] },
          { id: other.id, taskCount: 3, tasks: [] },
          { id: empty.id, taskCount: 0, tasks: [] },
        ],
      },
    });

    const filters = {
      projectId,
      sectionId: review.id,
      status: "next" as const,
      assigneeId: db.userId,
    };
    expect(await tasksList(filters, options)).toMatchObject({
      ok: true,
      data: { filters, total: 1, tasks: [{ id: assigned.id }] },
    });
    expect(
      await tasksList(
        { projectId, sectionId: review.id, view: "all", limit: 1 },
        options,
      ),
    ).toMatchObject({
      ok: true,
      data: { total: 7, tasks: [{ sectionId: review.id }] },
    });
    expect(await tasksList({ projectId, sectionId: null }, options)).toMatchObject({
      ok: true,
      data: {
        filters: { sectionId: null },
        total: 1,
        tasks: [{ id: unsorted.id, sectionId: null }],
      },
    });
  });
});
