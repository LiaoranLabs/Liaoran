import { describe, expect, it } from "vitest";

import { removeWorkspacePath } from "../src/lib/workspace-delete";

type Entry = { path: string; type: "file" | "directory" };

class FakeWorkspaceDeleteTarget {
  readonly deleted: Array<{ path: string; recursive: boolean }> = [];

  constructor(private readonly entriesByDir: Map<string, Entry[]>) {}

  async readDir(path: string): Promise<Entry[]> {
    return this.entriesByDir.get(path) ?? [];
  }

  async rm(
    path: string,
    opts?: { recursive?: boolean; force?: boolean },
  ): Promise<void> {
    if (opts?.recursive && path === "/memory/old-project") {
      throw new Error("LIKE or GLOB pattern too complex: SQLITE_ERROR");
    }
    this.deleted.push({ path, recursive: !!opts?.recursive });
  }
}

describe("removeWorkspacePath", () => {
  it("falls back to walking a directory when shell recursive rm hits SQLite pattern complexity", async () => {
    const target = new FakeWorkspaceDeleteTarget(
      new Map([
        [
          "/memory/old-project",
          [
            { path: "/memory/old-project/MEMORY.md", type: "file" },
            { path: "/memory/old-project/nested", type: "directory" },
          ],
        ],
        [
          "/memory/old-project/nested",
          [{ path: "/memory/old-project/nested/detail.md", type: "file" }],
        ],
      ]),
    );

    await removeWorkspacePath(target, "/memory/old-project", {
      recursive: true,
      force: true,
    });

    expect(target.deleted).toEqual([
      { path: "/memory/old-project/MEMORY.md", recursive: false },
      { path: "/memory/old-project/nested/detail.md", recursive: false },
      { path: "/memory/old-project/nested", recursive: false },
      { path: "/memory/old-project", recursive: false },
    ]);
  });
});
