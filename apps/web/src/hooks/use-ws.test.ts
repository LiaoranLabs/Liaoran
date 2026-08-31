import { QueryClient, type InfiniteData } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/access-session", () => ({ clearAccessSession: vi.fn() }));
vi.mock("@/lib/ws-auth", () => ({ resolveWsAuthDecision: vi.fn() }));
vi.mock("@/offline/runtime", () => ({
  offlineRuntime: {
    notifyWsConnected: vi.fn(),
    reconcile: vi.fn(),
  },
}));

import { invalidateByType } from "./use-ws";
import {
  type WorkspaceFileShareListItem,
  type WorkspaceFileSharePage,
  workspaceFileSharesKey,
} from "./use-workspace-files";

function share(id: string, path: string): WorkspaceFileShareListItem {
  return {
    id,
    path,
    fileSize: 1,
    createdAt: "2026-08-31T08:00:00.000Z",
  };
}

function setupQueryClient(shares: WorkspaceFileShareListItem[] = []) {
  const queryClient = new QueryClient();
  queryClient.setQueryData<InfiniteData<WorkspaceFileSharePage>>(
    workspaceFileSharesKey,
    {
      pages: [{ shares, nextCursor: null }],
      pageParams: [""],
    },
  );
  const invalidate = vi
    .spyOn(queryClient, "invalidateQueries")
    .mockResolvedValue(undefined);
  return { invalidate, queryClient };
}

function cachedSharePaths(queryClient: QueryClient): string[] {
  return (
    queryClient
      .getQueryData<InfiniteData<WorkspaceFileSharePage>>(
        workspaceFileSharesKey,
      )
      ?.pages.flatMap((page) => page.shares.map((item) => item.path)) ?? []
  );
}

describe("workspace websocket query invalidation", () => {
  it("removes only the changed file without refetching the share list", () => {
    const { invalidate, queryClient } = setupQueryClient([
      share("changed", "/report.txt"),
      share("kept", "/folder/kept.txt"),
    ]);

    invalidateByType(
      {
        type: "workspace.files-changed",
        path: "/report.txt",
        changeType: "update",
        entryType: "file",
      },
      queryClient,
    );

    expect(invalidate.mock.calls.map(([filters]) => filters.queryKey)).toEqual([
      ["workspace-files"],
      ["workspace-file"],
      ["workspace-file-share", "/report.txt"],
    ]);
    expect(cachedSharePaths(queryClient)).toEqual(["/folder/kept.txt"]);
  });

  it("removes directory descendants without refetching the share list", () => {
    const { invalidate, queryClient } = setupQueryClient([
      share("child", "/folder/child.txt"),
      share("nested", "/folder/nested/child.txt"),
      share("sibling", "/folder-other/child.txt"),
    ]);

    invalidateByType(
      {
        type: "workspace.files-changed",
        path: "/folder",
        changeType: "delete",
        entryType: "directory",
      },
      queryClient,
    );

    expect(invalidate.mock.calls.map(([filters]) => filters.queryKey)).toEqual([
      ["workspace-files"],
      ["workspace-file"],
      ["workspace-file-share"],
    ]);
    expect(cachedSharePaths(queryClient)).toEqual([
      "/folder-other/child.txt",
    ]);
  });

  it("refreshes only the affected share status when a path is available", () => {
    const { invalidate, queryClient } = setupQueryClient();

    invalidateByType(
      { type: "workspace.file-share-changed", path: "/report.txt" },
      queryClient,
    );

    expect(invalidate.mock.calls.map(([filters]) => filters.queryKey)).toEqual([
      ["workspace-file-share", "/report.txt"],
      ["workspace-file-shares"],
    ]);
  });

  it("refreshes all share statuses when a path is unavailable", () => {
    const { invalidate, queryClient } = setupQueryClient();

    invalidateByType({ type: "workspace.file-share-changed" }, queryClient);

    expect(invalidate.mock.calls.map(([filters]) => filters.queryKey)).toEqual([
      ["workspace-file-share"],
      ["workspace-file-shares"],
    ]);
  });
});
