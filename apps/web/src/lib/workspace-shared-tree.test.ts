import { describe, expect, it } from "vitest";
import type { WorkspaceFileShareListItem } from "@/hooks/use-workspace-files";
import {
  buildWorkspaceSharedTree,
  filterWorkspaceSharedFiles,
  type SharedWorkspaceTreeNode,
} from "./workspace-shared-tree";

function share(
  id: string,
  path: string,
  fileSize: number,
): WorkspaceFileShareListItem {
  return {
    id,
    path,
    fileSize,
    createdAt: "2026-08-31T08:00:00.000Z",
  };
}

function flatten(
  nodes: readonly SharedWorkspaceTreeNode[],
): SharedWorkspaceTreeNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children ?? [])]);
}

describe("buildWorkspaceSharedTree", () => {
  it("builds every ancestor and child from share paths alone", () => {
    const model = buildWorkspaceSharedTree(
      [
        share("a", "/workspace/projects/project-1/docs/a.md", 12),
        share("b", "/workspace/projects/project-1/b.txt", 34),
        share("c", "/workspace/memory/note.txt", 56),
      ],
      new Map([["project-1", "Alpha"]]),
    );
    const nodes = flatten(model.tree);

    expect(nodes.map((node) => node.id)).toEqual([
      "/workspace",
      "/workspace/memory",
      "/workspace/memory/note.txt",
      "/workspace/projects",
      "/workspace/projects/project-1",
      "/workspace/projects/project-1/docs",
      "/workspace/projects/project-1/docs/a.md",
      "/workspace/projects/project-1/b.txt",
    ]);
    expect(
      nodes.find((node) => node.id === "/workspace/projects/project-1")?.name,
    ).toBe("Alpha");
    expect(
      nodes.find(
        (node) => node.id === "/workspace/projects/project-1/docs/a.md",
      )?.size,
    ).toBe(12);
    expect(model.directoryPaths).toEqual(
      new Set([
        "/workspace",
        "/workspace/projects",
        "/workspace/projects/project-1",
        "/workspace/projects/project-1/docs",
        "/workspace/memory",
      ]),
    );
    expect(model.sharesByPath.get("/workspace/memory/note.txt")?.id).toBe("c");
  });

  it("deduplicates a repeated path", () => {
    const first = share("first", "/same.txt", 1);
    const model = buildWorkspaceSharedTree([
      first,
      share("second", "/same.txt", 2),
    ]);

    expect(model.tree).toHaveLength(1);
    expect(model.tree[0]?.size).toBe(1);
    expect(model.sharesByPath.get("/same.txt")).toBe(first);
  });
});

describe("filterWorkspaceSharedFiles", () => {
  const shares = [
    share("root", "/README.md", 1),
    share("nested", "/projects/Alpha/docs/guide.md", 2),
    share("uppercase", "/projects/Beta/REPORT.MD", 3),
    share("text", "/projects/Beta/notes.txt", 4),
  ];

  it("uses a case-insensitive path substring when there is no glob meta", () => {
    expect(
      filterWorkspaceSharedFiles(shares, "alpha/DOCS").map((item) => item.path),
    ).toEqual(["/projects/Alpha/docs/guide.md"]);
  });

  it("supports recursive extension globs without requiring a directory", () => {
    expect(
      filterWorkspaceSharedFiles(shares, "**/*.md").map((item) => item.path),
    ).toEqual(["/README.md", "/projects/Alpha/docs/guide.md"]);
  });

  it("searches the complete supplied share list without truncating at 500", () => {
    const manyShares = Array.from({ length: 501 }, (_, index) =>
      share(String(index), `/archive/file-${index}.md`, index),
    );

    expect(filterWorkspaceSharedFiles(manyShares, "**/*.md")).toHaveLength(501);
  });
});
