import { describe, expect, it } from "vitest";

import { buildTaskAttachmentUploadTarget } from "../src/lib/task-attachment-upload-target";

describe("task attachment upload route", () => {
  it("links projectless attachments through the workspace file viewer", () => {
    const target = buildTaskAttachmentUploadTarget({
      taskId: "task-1",
      safeName: "notes.pdf",
      projectId: null,
    });

    expect(target).toEqual({
      path: "/workspace/uploads/tasks/task-1/notes.pdf",
      storagePath: "/workspace/uploads/tasks/task-1/notes.pdf",
      uri: "/workspace?path=%2Fworkspace%2Fuploads%2Ftasks%2Ftask-1%2Fnotes.pdf",
    });
  });

  it("preserves the project workspace target for project-bound tasks", () => {
    const target = buildTaskAttachmentUploadTarget({
      taskId: "task-1",
      safeName: "notes.pdf",
      projectId: "project-1",
      projectWorkspacePath: "/workspace/projects/project-1",
    });

    expect(target).toEqual({
      projectId: "project-1",
      path: "/uploads/notes.pdf",
      storagePath: "/workspace/projects/project-1/uploads/notes.pdf",
      uri: "/workspace?path=%2Fworkspace%2Fprojects%2Fproject-1%2Fuploads%2Fnotes.pdf",
    });
  });
});
