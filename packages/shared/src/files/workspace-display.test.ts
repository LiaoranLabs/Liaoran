import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  projectNameById,
  workspaceDisplayPath,
  workspaceEntryDisplayName,
  workspaceSegmentLabel,
} from "./workspace-display.ts";

const names = projectNameById([
  { id: "abc-123", name: "My Project" },
  { id: "def-456", name: "Other" },
]);

describe("workspaceEntryDisplayName", () => {
  it("maps project dirs under /projects to their display name", () => {
    assert.equal(
      workspaceEntryDisplayName(
        "/workspace/projects",
        { type: "directory", name: "abc-123" },
        names,
      ),
      "My Project",
    );
  });

  it("falls back to the raw name for unknown projects", () => {
    assert.equal(
      workspaceEntryDisplayName(
        "/workspace/projects",
        { type: "directory", name: "gone-999" },
        names,
      ),
      "gone-999",
    );
  });

  it("leaves files and entries outside /projects untouched", () => {
    assert.equal(
      workspaceEntryDisplayName(
        "/workspace/projects",
        { type: "file", name: "abc-123" },
        names,
      ),
      "abc-123",
    );
    assert.equal(
      workspaceEntryDisplayName(
        "/workspace/projects/abc-123",
        { type: "directory", name: "def-456" },
        names,
      ),
      "def-456",
    );
  });
});

describe("workspaceSegmentLabel", () => {
  it("maps the project-id segment of a /projects breadcrumb", () => {
    const segments = ["workspace", "projects", "abc-123", "notes"];
    assert.equal(workspaceSegmentLabel(segments, 1, names), "projects");
    assert.equal(workspaceSegmentLabel(segments, 2, names), "My Project");
    assert.equal(workspaceSegmentLabel(segments, 3, names), "notes");
  });

  it("keeps segments of non-project dirs as-is", () => {
    assert.equal(
      workspaceSegmentLabel(["uploads", "abc-123"], 1, names),
      "abc-123",
    );
  });
});

describe("workspaceDisplayPath", () => {
  it("rewrites the project id in /projects paths", () => {
    assert.equal(
      workspaceDisplayPath("/workspace/projects/abc-123/notes/todo.md", names),
      "/workspace/projects/My Project/notes/todo.md",
    );
    assert.equal(
      workspaceDisplayPath("/workspace/projects/abc-123", names),
      "/workspace/projects/My Project",
    );
  });

  it("keeps unknown ids and non-project paths untouched", () => {
    assert.equal(
      workspaceDisplayPath("/workspace/projects/gone-999/a.txt", names),
      "/workspace/projects/gone-999/a.txt",
    );
    assert.equal(
      workspaceDisplayPath("/uploads/abc-123/a.txt", names),
      "/uploads/abc-123/a.txt",
    );
  });
});
