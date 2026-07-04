import { describe, expect, it } from "vitest";

import {
  formatProjectsListText,
  formatTaskUpdateText,
  parseGtdToolResult,
  type ProjectsListResult,
  type TaskUpdateResult,
} from "@liaoran/shared/agent/tool-results";

const PROJECTS: ProjectsListResult = {
  kind: "projects_list",
  includeArchived: false,
  projects: [
    {
      id: "p-1",
      name: "Alpha",
      dir: "/projects/alpha",
      archived: false,
      description: "First project",
    },
    { id: "p-2", name: "Beta", dir: null, archived: true, description: null },
  ],
};

const UPDATE: TaskUpdateResult = {
  kind: "task_update",
  task: { id: "t-1", title: "Ship it", status: "done" },
  changes: [{ field: "status", label: "Status", before: "next", after: "done" }],
};

describe("structured tool results", () => {
  it("formats projects_list exactly like the legacy markdown", () => {
    expect(formatProjectsListText(PROJECTS)).toBe(
      [
        "# Projects (2)",
        "- p-1 (/projects/alpha) — Alpha — First project",
        "- p-2 (no dir) — Beta [archived]",
      ].join("\n"),
    );
  });

  it("formats task_update exactly like the legacy markdown", () => {
    expect(formatTaskUpdateText(UPDATE)).toBe(
      [
        "# Task updated",
        "id: t-1",
        "title: Ship it",
        "status: done",
        "changed: status",
        "",
        "## Changes",
        "- Status: next → done",
      ].join("\n"),
    );
  });

  it("round-trips payloads through the transcript string form", () => {
    const parsed = parseGtdToolResult(JSON.stringify(PROJECTS));
    expect(parsed?.kind).toBe("projects_list");
    expect(parsed).toEqual(PROJECTS);
  });

  it("rejects legacy markdown and error strings", () => {
    expect(parseGtdToolResult("# Projects (2)\n- p-1 …")).toBeNull();
    expect(parseGtdToolResult("Task t-9 not found.")).toBeNull();
    expect(parseGtdToolResult('{"kind":"unknown_thing"}')).toBeNull();
  });
});
