import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = {
  prepareError: null as Error | null,
  prepared: [] as unknown[],
};
vi.mock("../src/agent/sandbox/provision", () => ({
  sandboxKeyForUser: async (userId: string) => userId,
  getUserSandbox: () => ({
    prepareWorkspace: async (config: unknown) => {
      fake.prepared.push(config);
      if (fake.prepareError) throw fake.prepareError;
    },
  }),
}));

vi.mock("../src/agent/sandbox/registry", () => ({
  touchSandboxThrottled: async () => {},
  deleteBackupObjects: async () => {},
}));
vi.mock("../src/lib/broadcast", () => ({ broadcastToUser: async () => {} }));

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
      {} as never,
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

  it("restores to a fresh sibling before replacing a dependency directory from an image", async () => {
    const exdev = Object.assign(new Error("Cross-device link"), { code: "EXDEV", path: backup.dir });
    const damaged = Object.assign(new Error("Backup integrity check failed"), { code: "BACKUP_INTEGRITY" });
    const archive = vi.fn()
      .mockRejectedValueOnce(exdev)
      .mockRejectedValueOnce(damaged)
      .mockRejectedValueOnce(exdev)
      .mockResolvedValueOnce(undefined);
    const exec = vi.fn(async () => ({
      output: async () => ({ exitCode: 0, stdout: new Uint8Array() }),
    }));
    const expiresAt = Date.now() + 3_600_000;
    const signal = new AbortController().signal;
    const restoreFromImage = () => restoreBackup(
      { exec } as never,
      { restore: archive } as never,
      { get: async () => ({ json: async () => ({ expiresAt }) }) } as never,
      backup,
      signal,
    );

    await expect(restoreFromImage()).rejects.toBe(damaged);
    expect(exec).not.toHaveBeenCalled();

    await expect(restoreFromImage()).resolves.toEqual({ ...backup, expiresAt });
    expect(archive).toHaveBeenNthCalledWith(3, backup, { dir: undefined, signal });
    const dir = archive.mock.calls[3][1].dir;
    expect(dir).toMatch(/^\/var\/lib\/liaoran\/local\.restore-[a-f0-9-]+$/);
    expect(archive.mock.calls[1][1].dir).not.toBe(dir);
    expect(exec).toHaveBeenCalledOnce();
    expect(exec).toHaveBeenCalledWith(["python3", "-c", expect.any(String), dir, backup.dir], { signal });
  });
});

describe("ensureWorkbenchReady", () => {
  const db = {} as TenantDb;
  beforeEach(() => {
    fake.prepared = [];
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

  it("prepares the user's own sandbox and passes a failed start on", async () => {
    await ensureWorkbenchReady(input("wb-ready"));
    expect(fake.prepared).toEqual([{ userId: "wb-ready", sandboxKey: "wb-ready" }]);
    fake.prepareError = new Error("network flake");
    await expect(ensureWorkbenchReady(input("wb-ready"))).rejects.toThrow(/network flake/);
  });

  it("preserves a credit block instead of describing it as a capacity failure", async () => {
    fake.prepareError = new Error("AI credit quota exhausted");
    const deps = createSandboxToolDeps({
      ...input("wb-blocked"),
      projectDir: "/workspace",
      commandJobs: { agentTaskId: "run-1", watch: async () => {} },
    });
    await expect(deps.getExec()).rejects.toMatchObject({ code: "ai_credits_exhausted" });
  });
});
