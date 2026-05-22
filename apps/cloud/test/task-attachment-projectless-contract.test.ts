import { describe, expect, it } from "vitest";

import { buildTaskAttachmentUploadTarget } from "../src/lib/task-attachment-upload-target";
import tasksRouteSource from "../src/routes/tasks.ts?raw";

describe("task attachment upload route", () => {
  it("does not require a project before accepting manual task uploads", () => {
    expect(tasksRouteSource).not.toContain("Assign a project first");
    expect(tasksRouteSource).not.toContain("if (!task.projectId)");
  });

  it("links projectless attachments through the workspace file viewer", () => {
    const target = buildTaskAttachmentUploadTarget({
      taskId: "task-1",
      safeName: "notes.pdf",
      projectId: null,
    });

    expect(target).toEqual({
      path: "/uploads/tasks/task-1/notes.pdf",
      storagePath: "/uploads/tasks/task-1/notes.pdf",
      uri: "/workspace?path=%2Fuploads%2Ftasks%2Ftask-1%2Fnotes.pdf",
    });
  });

  it("preserves the project workspace target for project-bound tasks", () => {
    const target = buildTaskAttachmentUploadTarget({
      taskId: "task-1",
      safeName: "notes.pdf",
      projectId: "project-1",
      projectWorkspacePath: "/projects/project-1",
    });

    expect(target).toEqual({
      projectId: "project-1",
      path: "/uploads/notes.pdf",
      storagePath: "/projects/project-1/uploads/notes.pdf",
      uri: "/projects/project-1?file=%2Fuploads%2Fnotes.pdf",
    });
  });

  it("exposes an attachment delete route that updates the task row", () => {
    expect(tasksRouteSource).toContain(
      'tasksRouter.delete("/:taskId/attachments/:attachmentId"',
    );
    expect(tasksRouteSource).toContain("attachmentId");
    expect(tasksRouteSource).toContain("nextAttachments");
    expect(tasksRouteSource).toContain('type: "task.updated"');
    expect(tasksRouteSource).toContain("taskService.updateTask(db, taskId, {");
  });

  it("broadcasts a wire-format task after review ack", () => {
    const routeStart = tasksRouteSource.indexOf(
      'tasksRouter.post("/:taskId/ack-review"',
    );
    const routeEnd = tasksRouteSource.indexOf(
      'tasksRouter.post("/:taskId/ask-ai"',
      routeStart,
    );
    const routeSource = tasksRouteSource.slice(routeStart, routeEnd);

    expect(routeStart).toBeGreaterThanOrEqual(0);
    expect(routeSource).toContain(
      "const task = await taskService.getTask(db, taskId);",
    );
    expect(routeSource).toContain("task,\n        }),");
    expect(routeSource).not.toContain('type: "task.updated",\n        task: row,');
  });
});
