import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/access-session", () => ({ invalidateAccessSession: vi.fn() }));
vi.mock("@/lib/ws-auth", () => ({ resolveWsAuthDecision: vi.fn() }));
vi.mock("@/offline/runtime", () => ({
  offlineRuntime: {
    notifyWsConnected: vi.fn(),
    reconcile: vi.fn(),
  },
}));

import { invalidateByType } from "./use-ws";
import { workspaceFileSharesKey } from "./use-workspace-files";

function setupQueryClient() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(workspaceFileSharesKey, [
    { id: "cached", path: "/cached.txt" },
  ]);
  const invalidate = vi
    .spyOn(queryClient, "invalidateQueries")
    .mockResolvedValue(undefined);
  return { invalidate, queryClient };
}

describe("workspace websocket query invalidation", () => {
  it("refreshes the command job list for the affected space", async () => {
    const { invalidate, queryClient } = setupQueryClient();
    await invalidateByType({ type: "sandbox.jobs-changed", tenantId: "org-a" }, queryClient);
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({
      queryKey: ["sandbox-jobs", "org-a"],
    });
  });

  it("refreshes profile identity and member names after a user update", async () => {
    const { invalidate, queryClient } = setupQueryClient();
    await invalidateByType(
      { type: "user.updated", userId: "person-a" },
      queryClient,
    );
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      [
        ["access-session"],
        ["users"],
        ["agents"],
        ["comments"],
        ["spaces"],
        ["organization"],
      ],
    );
  });

  it("cancels a pre-rename initial roster response before refreshing names", async () => {
    const queryClient = new QueryClient();
    const key = ["users", "task-owners", "org"];
    let resolveOld!: (value: Array<{ id: string; name: string }>) => void;
    const queryFn = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValue([{ id: "person-a", name: "New name" }]);
    const observer = new QueryObserver(queryClient, { queryKey: key, queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    const pending = observer.refetch();
    try {
      await invalidateByType(
        { type: "user.updated", userId: "person-a" },
        queryClient,
      );
      resolveOld([{ id: "person-a", name: "Old name" }]);
      await pending;
      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(queryClient.getQueryData(key)).toEqual([
        { id: "person-a", name: "New name" },
      ]);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it("does not synchronize the server-backed share list for file changes", () => {
    const { invalidate, queryClient } = setupQueryClient();
    const cachedShares = queryClient.getQueryData(workspaceFileSharesKey);

    invalidateByType(
      {
        type: "workspace.files-changed",
        path: "/report.txt",
        changeType: "update",
        entryType: "file",
      },
      queryClient,
    );

    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      [
        ["workspace-files"],
        ["workspace-file"],
        ["workspace-file-share", "/report.txt"],
      ],
    );
    expect(queryClient.getQueryData(workspaceFileSharesKey)).toBe(cachedShares);
  });

  it("only refreshes file-level share status for directory changes", () => {
    const { invalidate, queryClient } = setupQueryClient();

    invalidateByType(
      {
        type: "workspace.files-changed",
        path: "/folder",
        changeType: "delete",
        entryType: "directory",
      },
      queryClient,
    );

    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      [["workspace-files"], ["workspace-file"], ["workspace-file-share"]],
    );
  });

  it("does not refresh the server-backed list for share events", () => {
    const { invalidate, queryClient } = setupQueryClient();

    invalidateByType(
      { type: "workspace.file-share-changed", path: "/report.txt" },
      queryClient,
    );

    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      [["workspace-file-share", "/report.txt"]],
    );
  });

  it("refreshes all share statuses when a path is unavailable", () => {
    const { invalidate, queryClient } = setupQueryClient();

    invalidateByType({ type: "workspace.file-share-changed" }, queryClient);

    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      [["workspace-file-share"]],
    );
  });
});
