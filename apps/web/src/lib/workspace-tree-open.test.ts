import { describe, expect, it, vi } from "vitest";
import { openWorkspaceTreeDirectories } from "./workspace-tree-open";

describe("openWorkspaceTreeDirectories", () => {
  it("opens directories added by external state without reopening existing ones", () => {
    const openIds = new Set(["/"]);
    const open = vi.fn((id: string) => openIds.add(id));

    openWorkspaceTreeDirectories(
      {
        isOpen: (id) => openIds.has(id),
        open,
      },
      {
        "/": true,
        "/already-closed": false,
        "/new-parent": true,
      },
    );

    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith("/new-parent");
  });
});
