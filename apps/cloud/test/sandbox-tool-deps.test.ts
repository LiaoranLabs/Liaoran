import { beforeAll, describe, expect, it, vi } from "vitest";

// Mock the SDK + agents at the import boundary BEFORE tool-deps loads:
// getProjectSandbox resolves through @cloudflare/sandbox.getSandbox,
// and the hydrate path resolves the workspace via agents.getAgentByName.
const fake = {
  marker: false,
  restoreError: null as Error | null,
  restoreCalls: 0,
  readDirCalls: 0,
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
      // staging writes HYDRATE_MARKER at the end of a hydrate.
      fake.marker = true;
    },
  }),
}));
vi.mock("agents", () => ({
  getAgentByName: async () => ({
    readFileBytes: async () => null,
    readDir: async () => {
      fake.readDirCalls += 1;
      return [];
    },
  }),
}));

import {
  agentSandboxEnabled,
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
    expect(agentSandboxEnabled(["exec", "read"])).toBe(true);
  });

  it("a narrowed allowlist opts out by omitting exec", () => {
    expect(agentSandboxEnabled(["read", "execute_code"])).toBe(false);
  });
});

describe("ensureWorkbenchReady restore branches", () => {
  let db: UserDb;
  beforeAll(async () => {
    ({ db } = await provisionTestUser("Workbench Ready"));
  });

  function input(sandboxKey: string) {
    return {
      env: { Sandbox: {} as never, UserWorkspace: {} as never },
      db,
      userId: "u",
      sandboxKey,
      projectId: "p",
      projectDir: null,
      attachmentPaths: [],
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
    // fail and be retried, not fall through to hydrate.
    await expect(ensureWorkbenchReady(input(key))).rejects.toThrow(
      /will retry on next access/,
    );
    expect((await getSandboxRow(db, key))?.backupJson).toBe(
      JSON.stringify({ id: "good" }),
    );
  });

  it("warm container: no restore, no hydrate walk", async () => {
    const key = "wb-ready-warm";
    await touchSandbox(db, { sandboxKey: key, projectId: "p" });
    await setSandboxBackup(db, key, JSON.stringify({ id: "live" }));
    fake.marker = true;
    fake.restoreError = null;
    fake.restoreCalls = 0;
    fake.readDirCalls = 0;
    await ensureWorkbenchReady(input(key));
    expect(fake.restoreCalls).toBe(0);
    expect(fake.readDirCalls).toBe(0);
    expect((await getSandboxRow(db, key))?.backupJson).toBe(
      JSON.stringify({ id: "live" }),
    );
  });
});
