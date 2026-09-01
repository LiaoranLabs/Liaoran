import { describe, expect, it } from "vitest";
import {
  fetchAllWorkspaceFileShares,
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
describe("workspace file share list API", () => {
  it("uses a stable list key and forwards the opaque keyset cursor", () => {
    expect(workspaceFileSharesKey).toEqual(["workspace-file-shares"]);
    expect(workspaceFileSharesPageUrl()).toBe(
      "/workspace/file/shares?limit=100",
    );
    expect(workspaceFileSharesPageUrl("created_at:id/next")).toBe(
      "/workspace/file/shares?limit=100&cursor=created_at%3Aid%2Fnext",
    );
  });

  it("fetches every page from the server starting at the first page", async () => {
    const requestedUrls: string[] = [];
    const pages = new Map<string, WorkspaceFileSharePage>([
      [workspaceFileSharesPageUrl(), page([alpha], "cursor-2")],
      [workspaceFileSharesPageUrl("cursor-2"), page([beta], null)],
    ]);

    const shares = await fetchAllWorkspaceFileShares(async (url) => {
      requestedUrls.push(url);
      const result = pages.get(url);
      if (!result) throw new Error(`Unexpected URL: ${url}`);
      return result;
    });

    expect(requestedUrls).toEqual([
      workspaceFileSharesPageUrl(),
      workspaceFileSharesPageUrl("cursor-2"),
    ]);
    expect(shares).toEqual([alpha, beta]);
  });

  it("rejects a repeated cursor instead of looping forever", async () => {
    await expect(
      fetchAllWorkspaceFileShares(async () => page([alpha], "same-cursor")),
    ).rejects.toThrow("pagination cursor repeated");
  });
});
