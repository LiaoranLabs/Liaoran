import { describe, expect, it } from "vitest";

import {
  buildWorkspaceUploadPath,
  parentDirForUploadPath,
} from "../src/lib/workspace-upload-path";
import {
  MAX_UPLOAD_DEPTH,
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_RELATIVE_PATH_CHARS,
  MAX_UPLOAD_REQUEST_BYTES,
  WorkspaceUploadError,
  WorkspaceUploadTooLargeError,
  assertWorkspaceUploadContentLength,
  buildConflictRenamePath,
  prepareWorkspaceUploadPlan,
} from "../src/lib/workspace-upload-request";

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

  it("binds manifest entries to file:<id> fields without relying on multipart order", () => {
    const alpha = new File(["alpha"], "alpha.txt");
    const beta = new File(["beta"], "beta.txt");
    const plan = prepareWorkspaceUploadPlan({
      dir: "/workspace",
      body: {
        manifest: JSON.stringify({
          conflict: "rename",
          files: [
            { id: "b", relativePath: "folder/beta.txt" },
            { id: "a", relativePath: "alpha.txt" },
          ],
        }),
        "file:a": alpha,
        "file:b": beta,
      },
    });

    expect(plan.conflict).toBe("rename");
    expect(plan.files.map((item) => [item.file.name, item.path])).toEqual([
      ["beta.txt", "/workspace/folder/beta.txt"],
      ["alpha.txt", "/workspace/alpha.txt"],
    ]);
  });

  it("rejects manifest entries whose file field is missing", () => {
    expect(() =>
      prepareWorkspaceUploadPlan({
        dir: "/workspace",
        body: {
          manifest: JSON.stringify({
            files: [{ id: "missing", relativePath: "missing.txt" }],
          }),
        },
      }),
    ).toThrow(WorkspaceUploadError);
  });

  it("enforces upload count, size, depth, and relative path length limits", () => {
    expect(() =>
      prepareWorkspaceUploadPlan({
        dir: "/workspace",
        body: {
          manifest: JSON.stringify({
            files: Array.from({ length: MAX_UPLOAD_FILES + 1 }, (_, index) => ({
              id: `f${index}`,
              relativePath: `${index}.txt`,
            })),
          }),
        },
      }),
    ).toThrow(/Too many files/);

    expect(() =>
      prepareWorkspaceUploadPlan({
        dir: "/workspace",
        body: {
          manifest: JSON.stringify({
            files: [{ id: "large", relativePath: "large.bin" }],
          }),
          "file:large": new File(
            [new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1)],
            "large.bin",
          ),
        },
      }),
    ).toThrow(/too large/);

    expect(() =>
      prepareWorkspaceUploadPlan({
        dir: "/workspace",
        body: {
          manifest: JSON.stringify({
            files: [
              {
                id: "deep",
                relativePath: `${Array.from({ length: MAX_UPLOAD_DEPTH + 1 }, () => "x").join("/")}.txt`,
              },
            ],
          }),
          "file:deep": new File(["x"], "deep.txt"),
        },
      }),
    ).toThrow(/too deep/);

    expect(() =>
      prepareWorkspaceUploadPlan({
        dir: "/workspace",
        body: {
          manifest: JSON.stringify({
            files: [
              {
                id: "long",
                relativePath: `${"x".repeat(MAX_UPLOAD_RELATIVE_PATH_CHARS + 1)}.txt`,
              },
            ],
          }),
          "file:long": new File(["x"], "long.txt"),
        },
      }),
    ).toThrow(/too long/);
  });

  it("builds explicit rename conflict paths", () => {
    expect(buildConflictRenamePath("/workspace/report.md", 1)).toBe(
      "/workspace/report (1).md",
    );
    expect(buildConflictRenamePath("/workspace/archive", 2)).toBe(
      "/workspace/archive (2)",
    );
  });

  it("rejects declared multipart requests above the upload guard before parsing", () => {
    expect(() =>
      assertWorkspaceUploadContentLength(String(MAX_UPLOAD_REQUEST_BYTES)),
    ).not.toThrow();

    expect(() =>
      assertWorkspaceUploadContentLength(String(MAX_UPLOAD_REQUEST_BYTES + 1)),
    ).toThrow(WorkspaceUploadTooLargeError);
  });

  it("uses the plan file limit when preparing an upload", () => {
    expect(() =>
      prepareWorkspaceUploadPlan({
        dir: "/workspace",
        maxFileBytes: 10,
        body: {
          manifest: JSON.stringify({
            files: [{ id: "large", relativePath: "Pencil-mac-arm64.dmg" }],
          }),
          "file:large": new File(
            [new Uint8Array(11)],
            "Pencil-mac-arm64.dmg",
          ),
        },
      }),
    ).toThrow(/11 B > 10 B/);
  });
});
