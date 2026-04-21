import { describe, expect, it } from "vitest";

import { buildSidebarCreateBoardInput, getSidebarProjectSettingsHref } from "./sidebar.helpers";

describe("sidebar helpers", () => {
  it("routes project rows to project settings", () => {
    expect(getSidebarProjectSettingsHref("project-123")).toBe(
      "/projects/project-123/settings",
    );
  });

  it("uses the first board gap when creating a board in an empty project", () => {
    expect(buildSidebarCreateBoardInput("project-123", [])).toEqual({
      projectId: "project-123",
      position: 65_536,
    });
  });

  it("appends new boards after the highest existing board position", () => {
    expect(
      buildSidebarCreateBoardInput("project-123", [
        {
          id: "board-1",
          projectId: "project-123",
          name: "Default",
          position: 65_536,
          archivedAt: null,
          createdAt: new Date("2026-01-01T00:00:00Z"),
          updatedAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          id: "board-2",
          projectId: "project-123",
          name: "Planning",
          position: 196_608,
          archivedAt: null,
          createdAt: new Date("2026-01-02T00:00:00Z"),
          updatedAt: new Date("2026-01-02T00:00:00Z"),
        },
      ]),
    ).toEqual({
      projectId: "project-123",
      position: 262_144,
    });
  });
});
