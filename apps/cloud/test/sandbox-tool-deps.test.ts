import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = {
  marker: false,
  restoreError: null as Error | null,
  restoreCalls: 0,
  rows: new Map<string, { backupJson: string | null }>(),
};
vi.mock("../src/agent/sandbox/provision", () => ({
  getProjectSandbox: () => ({
    isWorkspaceReady: async () => fake.marker,
    markWorkspaceReady: async () => {
      fake.marker = true;
    },
    configureWorkspace: async () => fake.marker,
    restoreBackup: async (backup: { id: string }) => {
      fake.restoreCalls += 1;
      if (fake.restoreError) throw fake.restoreError;
      return backup;
    },
  }),
}));

vi.mock("../src/agent/sandbox/registry", () => ({
  getSandboxRow: async (_db: unknown, key: string) =>
    fake.rows.get(key) ?? null,
  setSandboxBackup: async (
    _db: unknown,
    key: string,
    backupJson: string | null,
  ) => {
    fake.rows.set(key, { backupJson });
  },
  touchSandbox: async (
    _db: unknown,
    { sandboxKey }: { sandboxKey: string },
  ) => {
    fake.rows.set(sandboxKey, { backupJson: null });
  },
  touchSandboxThrottled: async () => {},
  deleteBackupObjects: async () => {},
}));
vi.mock("../src/services/project-workspace", () => ({
  resolveProjectDir: async () => "/workspace/projects/p",
}));
vi.mock("../src/lib/broadcast", () => ({ broadcastToUser: async () => {} }));

import {
  getSandboxRow,
  setSandboxBackup,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import {
  agentSandboxEnabled,
  ensureWorkbenchReady,
} from "../src/agent/sandbox/tool-deps";
import type { TenantDb } from "../src/db";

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
  let db: TenantDb;
  beforeEach(async () => {
    db = {} as TenantDb;
    fake.rows.clear();
    fake.restoreCalls = 0;
  });

  function input(sandboxKey: string) {
    // UserData: broadcastToUser swallows its own failures, so an empty
    // namespace stub is enough for the cold-path status broadcast.
    return {
      env: {
        Sandbox: {} as never,
        UserData: {} as never,
        UserWorkspace: {} as never,
        BACKUP_BUCKET: {} as never,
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
    await setSandboxBackup(
      db,
      key,
      JSON.stringify({ id: "dead", dir: "/var/lib/liaoran/local" }),
    );
    fake.marker = false;
    fake.restoreError = new Error("restore failed: BACKUP_EXPIRED");
    await ensureWorkbenchReady(input(key));
    expect((await getSandboxRow(db, key))?.backupJson).toBeNull();
  });

  it("transient restore failure: KEEPS the handle and FAILS the touch", async () => {
    const key = "wb-ready-flake";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    await setSandboxBackup(
      db,
      key,
      JSON.stringify({ id: "good", dir: "/var/lib/liaoran/local" }),
    );
    fake.marker = false;
    fake.restoreError = new Error("network flake");
    // Proceeding onto a fresh disk would let the NEXT snapshot replace
    // (and rolling-delete) the preserved handle — so the touch must
    // fail and be retried, not fall through to fresh provisioning.
    await expect(ensureWorkbenchReady(input(key))).rejects.toThrow(
      /will retry on next access/,
    );
    expect((await getSandboxRow(db, key))?.backupJson).toBe(
      JSON.stringify({ id: "good", dir: "/var/lib/liaoran/local" }),
    );
    await expect(ensureWorkbenchReady(input(key))).rejects.toThrow(
      /will retry on next access/,
    );
    expect(fake.restoreCalls).toBe(2);
  });

  it("warm container: no restore, no re-provisioning", async () => {
    const key = "wb-ready-warm";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    await setSandboxBackup(
      db,
      key,
      JSON.stringify({ id: "live", dir: "/var/lib/liaoran/local" }),
    );
    fake.marker = true;
    fake.restoreError = null;
    fake.restoreCalls = 0;
    await ensureWorkbenchReady(input(key));
    expect(fake.restoreCalls).toBe(0);
    expect((await getSandboxRow(db, key))?.backupJson).toBe(
      JSON.stringify({ id: "live", dir: "/var/lib/liaoran/local" }),
    );
  });
});
