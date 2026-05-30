import { describe, expect, it } from "vitest";

import {
  buildWorkspaceUploadPath,
  parentDirForUploadPath,
} from "../src/lib/workspace-upload-path";

describe("workspace upload paths", () => {
  it("preserves a browser directory upload's relative path under the target directory", () => {
    expect(
      buildWorkspaceUploadPath({
        dir: "/projects/demo",
        relativePath: "skills/refactor/SKILL.md",
        fallbackName: "SKILL.md",
      }),
    ).toBe("/projects/demo/skills/refactor/SKILL.md");
  });

  it("sanitizes path segments so uploaded directories cannot escape the target directory", () => {
    expect(
      buildWorkspaceUploadPath({
        dir: "/workspace",
        relativePath: "../.ssh/../../notes?.md",
        fallbackName: "notes?.md",
      }),
    ).toBe("/workspace/ssh/notes_.md");
  });

  it("falls back to the browser filename for ordinary file uploads", () => {
    const path = buildWorkspaceUploadPath({
      dir: "/",
      relativePath: "",
      fallbackName: "todo:list.md",
    });

    expect(path).toBe("/todo_list.md");
    expect(parentDirForUploadPath(path)).toBe("/");
  });

  it("returns the nested parent directory for recursive mkdir before writing bytes", () => {
    expect(parentDirForUploadPath("/projects/demo/a/b/c.txt")).toBe(
      "/projects/demo/a/b",
    );
  });
});
