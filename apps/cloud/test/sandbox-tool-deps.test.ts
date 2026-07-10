import { beforeAll, describe, expect, it, vi } from "vitest";

// Mock the SDK at the import boundary BEFORE tool-deps loads:
// getProjectSandbox resolves through @cloudflare/sandbox.getSandbox.
const fake = {
  marker: false,
  restoreError: null as Error | null,
  restoreCalls: 0,
  workspaceStats: {} as Record<string, { type: string; size?: number }>,
  workspaceDirs: {} as Record<
    string,
    Array<{ type: string; path: string }>
  >,
  workspaceReadDirCalls: [] as Array<{
    dir: string;
    opts: { limit?: number; offset?: number } | undefined;
    returned: number;
  }>,
};
vi.mock("@cloudflare/sandbox", () => ({
  getSandbox: () => ({
    readFile: async () => {
      if (fake.marker) return { content: "1" };
      throw new Error("ENOENT");
    },
    restoreBackup: async () => {
      fake.restoreCalls += 1;
      if (fake.restoreError) throw fake.restoreError;
      fake.marker = true;
    },
    mkdir: async () => {},
    writeFile: async () => {
      // staging writes PROVISION_MARKER at the end of provisioning.
      fake.marker = true;
    },
  }),
}));
vi.mock("agents", () => ({
  getAgentByName: async () => ({
    stat: async (path: string) => fake.workspaceStats[path] ?? null,
    // Mirrors UserWorkspace.fileHandle: metadata for regular files,
    // null for directories/missing paths. r2Key null → callers fall
    // back to readFileStream, keeping these tests' RPC accounting.
    fileHandle: async (path: string) => {
      const stat = fake.workspaceStats[path];
      if (!stat || stat.type !== "file") return null;
      return {
        size: stat.size ?? 0,
        mimeType: null,
        updatedAt: 0,
        r2Key: null,
      };
    },
    readDir: async (
      dir: string,
      opts?: { limit?: number; offset?: number },
    ) => {
      const entries = fake.workspaceDirs[dir] ?? [];
      const offset = opts?.offset ?? 0;
      const page = entries.slice(
        offset,
        opts?.limit === undefined ? undefined : offset + opts.limit,
      );
      fake.workspaceReadDirCalls.push({ dir, opts, returned: page.length });
      return page;
    },
    readFileStream: async () => null,
  }),
}));

import {
  agentSandboxEnabled,
  createSandboxToolDeps,
  ensureWorkbenchReady,
} from "../src/agent/sandbox/tool-deps";
import {
  getSandboxRow,
  setSandboxBackup,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import type { UserDb } from "../src/lib/user-db";
import { provisionTestUser } from "./user-fixture";

describe("sandbox enablement", () => {
  it("is default-enabled — empty/missing allowlist means all tools", () => {
    expect(agentSandboxEnabled([])).toBe(true);
    expect(agentSandboxEnabled(null)).toBe(true);
    expect(agentSandboxEnabled(undefined)).toBe(true);
    expect(agentSandboxEnabled(["sandbox", "read"])).toBe(true);
  });

  it("does not infer sandbox access from obsolete tool names", () => {
    expect(agentSandboxEnabled(["exec", "read"])).toBe(false);
  });

  it("a narrowed allowlist opts out by omitting sandbox", () => {
    expect(agentSandboxEnabled(["read", "execute_code"])).toBe(false);
  });
});

describe("ensureWorkbenchReady restore branches", () => {
  let db: UserDb;
  beforeAll(async () => {
    ({ db } = await provisionTestUser("Workbench Ready"));
  });

  function input(sandboxKey: string) {
    // UserData: broadcastToUser swallows its own failures, so an empty
    // namespace stub is enough for the cold-path status broadcast.
    // UserWorkspace: only sandbox_cp touches it — never these paths.
    return {
      env: {
        Sandbox: {} as never,
        UserData: {} as never,
        UserWorkspace: {} as never,
        liaoran_artifacts: {} as never,
      },
      db,
      userId: "u",
      sandboxKey,
      projectId: "p",
    };
  }

  it("clears a provably dead handle (BACKUP_EXPIRED) and proceeds", async () => {
    const key = "wb-ready-dead";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    await setSandboxBackup(db, key, JSON.stringify({ id: "dead" }));
    fake.marker = false;
    fake.restoreError = new Error("restore failed: BACKUP_EXPIRED");
    await ensureWorkbenchReady(input(key));
    expect((await getSandboxRow(db, key))?.backupJson).toBeNull();
  });

  it("transient restore failure: KEEPS the handle and FAILS the touch", async () => {
    const key = "wb-ready-flake";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    await setSandboxBackup(db, key, JSON.stringify({ id: "good" }));
    fake.marker = false;
    fake.restoreError = new Error("network flake");
    // Proceeding onto a fresh disk would let the NEXT snapshot replace
    // (and rolling-delete) the preserved handle — so the touch must
    // fail and be retried, not fall through to fresh provisioning.
    await expect(ensureWorkbenchReady(input(key))).rejects.toThrow(
      /will retry on next access/,
    );
    expect((await getSandboxRow(db, key))?.backupJson).toBe(
      JSON.stringify({ id: "good" }),
    );
  });

  it("warm container: no restore, no re-provisioning", async () => {
    const key = "wb-ready-warm";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    await setSandboxBackup(db, key, JSON.stringify({ id: "live" }));
    fake.marker = true;
    fake.restoreError = null;
    fake.restoreCalls = 0;
    await ensureWorkbenchReady(input(key));
    expect(fake.restoreCalls).toBe(0);
    expect((await getSandboxRow(db, key))?.backupJson).toBe(
      JSON.stringify({ id: "live" }),
    );
  });

  it("paginates directory entries and stops as soon as the 201st file is found", async () => {
    const key = "wb-copy-file-cap";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    fake.marker = true;
    fake.restoreError = null;
    fake.workspaceReadDirCalls = [];
    fake.workspaceStats = { "/large": { type: "directory" } };
    fake.workspaceDirs = {
      "/large": [
        ...Array.from({ length: 201 }, (_, i) => ({
          type: "directory",
          path: `/large/a${String(i).padStart(3, "0")}`,
        })),
        { type: "directory", path: "/large/z-full" },
      ],
      "/large/z-full": Array.from({ length: 201 }, (_, i) => ({
        type: "file",
        path: `/large/z-full/${i}.txt`,
      })),
    };

    const deps = createSandboxToolDeps(input(key), "task-copy-file-cap");

    await expect(
      deps.copyFromWorkspace({
        src: "/large",
        dest: "/workspace/project/large",
      }),
    ).rejects.toThrow(/over the 200-file sandbox_cp cap/);
    expect(fake.workspaceReadDirCalls).toEqual([
      {
        dir: "/large",
        opts: { limit: 201, offset: 0 },
        returned: 201,
      },
      {
        dir: "/large",
        opts: { limit: 201, offset: 201 },
        returned: 1,
      },
      {
        dir: "/large/z-full",
        opts: { limit: 201, offset: 0 },
        returned: 201,
      },
    ]);
  });

  it("bounds the first readDir RPC for a flat directory with 10,000 files", async () => {
    const key = "wb-copy-flat-file-cap";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    fake.marker = true;
    fake.restoreError = null;
    fake.workspaceReadDirCalls = [];
    fake.workspaceStats = { "/flat": { type: "directory" } };
    fake.workspaceDirs = {
      "/flat": Array.from({ length: 10_000 }, (_, i) => ({
        type: "file",
        path: `/flat/${i}.txt`,
      })),
    };

    const deps = createSandboxToolDeps(input(key), "task-copy-flat-file-cap");

    await expect(
      deps.copyFromWorkspace({
        src: "/flat",
        dest: "/workspace/project/flat",
      }),
    ).rejects.toThrow(/over the 200-file sandbox_cp cap/);
    expect(fake.workspaceReadDirCalls).toEqual([
      {
        dir: "/flat",
        opts: { limit: 201, offset: 0 },
        returned: 201,
      },
    ]);
  });
});
