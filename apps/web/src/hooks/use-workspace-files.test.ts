import { describe, expect, it } from "vitest";
import {
  removeWorkspaceFileSharesFromPages,
  type WorkspaceFileSharePage,
  workspaceFileSharesKey,
  workspaceFileSharesPageUrl,
} from "./use-workspace-files";

function page(
  shares: WorkspaceFileSharePage["shares"],
  nextCursor: string | null,
): WorkspaceFileSharePage {
  return { shares, nextCursor };
}

const alpha = {
  id: "alpha",
  path: "/alpha.txt",
  fileSize: 10,
  createdAt: "2026-08-31T08:00:00.000Z",
};
const beta = {
  id: "beta",
  path: "/beta.txt",
  fileSize: 20,
  createdAt: "2026-08-31T07:00:00.000Z",
};
const folderChild = {
  id: "folder-child",
  path: "/folder/child.txt",
  fileSize: 30,
  createdAt: "2026-08-31T06:00:00.000Z",
};
const nestedChild = {
  id: "nested-child",
  path: "/folder/nested/child.txt",
  fileSize: 40,
  createdAt: "2026-08-31T05:00:00.000Z",
};
const similarPrefix = {
  id: "similar-prefix",
  path: "/folder-other/child.txt",
  fileSize: 50,
  createdAt: "2026-08-31T04:00:00.000Z",
};

describe("workspace file share list cache", () => {
  it("uses a stable list key and forwards the opaque keyset cursor", () => {
    expect(workspaceFileSharesKey).toEqual(["workspace-file-shares"]);
    expect(workspaceFileSharesPageUrl()).toBe(
      "/workspace/file/shares?limit=100",
    );
    expect(workspaceFileSharesPageUrl("created_at:id/next")).toBe(
      "/workspace/file/shares?limit=100&cursor=created_at%3Aid%2Fnext",
    );
  });

  it("removes an id from an infinite page without changing cursor state", () => {
    const data = {
      pages: [page([alpha], "cursor-2"), page([beta], null)],
      pageParams: ["", "cursor-2"],
    };

    const next = removeWorkspaceFileSharesFromPages(data, [
      {
        id: beta.id,
        path: beta.path,
      },
    ]);

    expect(next?.pages).toEqual([
      page([alpha], "cursor-2"),
      page([], null),
    ]);
    expect(next?.pageParams).toEqual(data.pageParams);
  });

  it("uses the path fallback for the existing file-level stop action", () => {
    const data = {
      pages: [page([alpha, beta], null)],
      pageParams: [""],
    };

    const next = removeWorkspaceFileSharesFromPages(data, [
      { path: alpha.path },
    ]);

    expect(next?.pages[0]?.shares).toEqual([beta]);
  });

  it("removes an exact path without removing descendants", () => {
    const data = {
      pages: [page([alpha, folderChild, nestedChild], null)],
      pageParams: [""],
    };

    const next = removeWorkspaceFileSharesFromPages(data, [
      { path: folderChild.path },
    ]);

    expect(next?.pages[0]?.shares).toEqual([alpha, nestedChild]);
  });

  it("removes a directory prefix without matching a similar sibling", () => {
    const data = {
      pages: [page([folderChild, nestedChild, similarPrefix], null)],
      pageParams: [""],
    };

    const next = removeWorkspaceFileSharesFromPages(data, [
      { path: "/folder", includeDescendants: true },
    ]);

    expect(next?.pages[0]?.shares).toEqual([similarPrefix]);
  });

  it("applies exact and prefix removals in one cache pass", () => {
    const data = {
      pages: [
        page([alpha, folderChild], "cursor-2"),
        page([nestedChild, similarPrefix, beta], null),
      ],
      pageParams: ["", "cursor-2"],
    };

    const next = removeWorkspaceFileSharesFromPages(data, [
      { path: alpha.path },
      { path: "/folder", includeDescendants: true },
      { path: beta.path },
    ]);

    expect(next?.pages).toEqual([
      page([], "cursor-2"),
      page([similarPrefix], null),
    ]);
    expect(next?.pageParams).toEqual(data.pageParams);
  });

  it("keeps the cached object when no share matches", () => {
    const data = {
      pages: [page([alpha], null)],
      pageParams: [""],
    };

    expect(
      removeWorkspaceFileSharesFromPages(data, [
        {
          id: "missing",
          path: "/missing.txt",
        },
      ]),
    ).toBe(data);
  });
});
