import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = {
  prepared: { staleBackup: false },
  prepareError: null as Error | null,
  backups: [] as unknown[],
  rows: new Map<string, { backupJson: string | null }>(),
};
vi.mock("../src/agent/sandbox/provision", () => ({
  sandboxKeyForUser: async (userId: string) => userId,
  getUserSandbox: () => ({
    prepareWorkspace: async (_config: unknown, backup: unknown) => {
      fake.backups.push(backup);
      if (fake.prepareError) throw fake.prepareError;
      return fake.prepared;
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
  touchSandbox: async (_db: unknown, sandboxKey: string) => {
    fake.rows.set(sandboxKey, { backupJson: null });
  },
  touchSandboxThrottled: async () => {},
  deleteBackupObjects: async () => {},
}));
vi.mock("../src/lib/broadcast", () => ({ broadcastToUser: async () => {} }));

import {
  getSandboxRow,
  setSandboxBackup,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import {
  agentSandboxEnabled,
  createSandboxToolDeps,
  ensureWorkbenchReady,
} from "../src/agent/sandbox/tool-deps";
import {
  type Backup,
  BackupGoneError,
  restoreBackup,
} from "../src/agent/sandbox/backups";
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

describe("restoreBackup", () => {
  const backup = {
    id: "00000000-0000-0000-0000-000000000000",
    dir: "/var/lib/liaoran/local",
    format: "tar+zstd/1",
    expiresAt: 0,
  } as Backup;
  const restore = (
    meta: { expiresAt: number } | null,
    record = backup,
    archive = async () => {},
  ) =>
    restoreBackup(
      { restore: archive } as never,
      { get: async () => meta && { json: async () => meta } } as never,
      record,
    );

  it("reports invalid, missing and expired backups as gone", async () => {
    const future = { expiresAt: Date.now() + 3_600_000 };
    await expect(
      restore(future, { ...backup, dir: "/elsewhere" }),
    ).rejects.toBeInstanceOf(BackupGoneError);
    await expect(restore(null)).rejects.toBeInstanceOf(BackupGoneError);
    await expect(restore({ expiresAt: Date.now() })).rejects.toBeInstanceOf(
      BackupGoneError,
    );
    await expect(restore(future)).resolves.toMatchObject(future);
  });

  it("reports a missing archive as gone and other restore failures as transient", async () => {
    const future = { expiresAt: Date.now() + 3_600_000 };
    const sdkError = (code: string) =>
      Object.assign(new Error(code), {
        name: "SandboxBackupError",
        code,
        operation: "restore",
        path: "/var/lib/liaoran/local",
        detail: code,
      });
    await expect(
      restore(future, backup, async () => {
        throw sdkError("BACKUP_NOT_FOUND");
      }),
    ).rejects.toBeInstanceOf(BackupGoneError);
    await expect(
      restore(future, backup, async () => {
        throw sdkError("BACKUP_TRANSFER");
      }),
    ).rejects.not.toBeInstanceOf(BackupGoneError);
  });
});

describe("ensureWorkbenchReady restore branches", () => {
  const backupJson = JSON.stringify({
    id: "b",
    dir: "/var/lib/liaoran/local",
  });
  let db: TenantDb;
  beforeEach(async () => {
    db = {} as TenantDb;
    fake.rows.clear();
    fake.backups = [];
    fake.prepared = { staleBackup: false };
    fake.prepareError = null;
  });

  function input(sandboxKey: string) {
    return {
      env: {
        Sandbox: {} as never,
        UserWorkspace: {} as never,
        BACKUP_BUCKET: {} as never,
      },
      db,
      userId: sandboxKey,
    };
  }

  async function seed(key: string) {
    await touchSandbox(db, key);
    await setSandboxBackup(db, key, backupJson);
  }

  it("passes the stored backup and clears it when the sandbox reports it stale", async () => {
    const key = "wb-ready-dead";
    await seed(key);
    fake.prepared = { staleBackup: true };
    await ensureWorkbenchReady(input(key));
    expect(fake.backups).toEqual([JSON.parse(backupJson)]);
    expect((await getSandboxRow(db, key))?.backupJson).toBeNull();
  });

  it("keeps the backup and fails when the restore fails transiently", async () => {
    const key = "wb-ready-flake";
    await seed(key);
    fake.prepareError = new Error("network flake");
    await expect(ensureWorkbenchReady(input(key))).rejects.toThrow(
      /network flake/,
    );
    expect((await getSandboxRow(db, key))?.backupJson).toBe(backupJson);
  });

  it("keeps the backup when the sandbox does not report it stale", async () => {
    const key = "wb-ready-kept";
    await seed(key);
    await ensureWorkbenchReady(input(key));
    expect((await getSandboxRow(db, key))?.backupJson).toBe(backupJson);
  });

  it("preserves a credit block instead of describing it as a capacity failure", async () => {
    fake.prepareError = new Error("AI credit quota exhausted");
    const deps = createSandboxToolDeps({ ...input("wb-blocked"), projectDir: "/workspace" });
    await expect(deps.getExec()).rejects.toMatchObject({ code: "ai_credits_exhausted" });
  });
});
