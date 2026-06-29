import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import * as control from "../src/db/control/schema";
import { BillingLimitError } from "../src/lib/billing/errors";
import {
  assertCanWriteWorkspaceFile,
  evaluateWorkspaceWriteQuota,
  measureWorkspaceCopyQuota,
  type WorkspaceQuotaEntry,
} from "../src/lib/billing/workspace-quota";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";

const PERIOD_START = new Date("2026-06-01T00:00:00.000Z");
const PERIOD_END = new Date("2026-07-01T00:00:00.000Z");
const NOW = new Date("2026-06-06T12:00:00.000Z");

type FakeEntry = WorkspaceQuotaEntry & {
  name: string;
  mimeType: string;
  createdAt: number;
  updatedAt: number;
};

class FakeWorkspace {
  private entries = new Map<string, FakeEntry>();

  constructor(
    files: Record<
      string,
      { type: "file" | "directory" | "symlink"; size?: number }
    > = {},
    private readonly totalBytesOverride?: number,
  ) {
    this.addDirectory("/");
    for (const [path, entry] of Object.entries(files)) {
      if (entry.type === "directory") {
        this.addDirectory(path);
      } else if (entry.type === "file") {
        this.addFile(path, entry.size ?? 0);
      } else {
        this.addSymlink(path);
      }
    }
  }

  async stat(path: string): Promise<FakeEntry | null> {
    return this.entries.get(normalizePath(path)) ?? null;
  }

  async lstat(path: string): Promise<FakeEntry | null> {
    return this.stat(path);
  }

  async readDir(path: string): Promise<FakeEntry[]> {
    const dir = normalizePath(path);
    return [...this.entries.values()].filter(
      (entry) => entry.path !== dir && parentDir(entry.path) === dir,
    );
  }

  async getWorkspaceInfo(): Promise<{ totalBytes: number }> {
    return {
      totalBytes:
        this.totalBytesOverride ??
        [...this.entries.values()]
          .filter((entry) => entry.type === "file")
          .reduce((sum, entry) => sum + entry.size, 0),
    };
  }

  private addFile(path: string, size: number): void {
    this.ensureParent(path);
    this.entries.set(normalizePath(path), makeEntry(path, "file", size));
  }

  private addDirectory(path: string): void {
    const normalized = normalizePath(path);
    if (normalized !== "/") this.ensureParent(normalized);
    this.entries.set(normalized, makeEntry(normalized, "directory", 0));
  }

  private addSymlink(path: string): void {
    this.ensureParent(path);
    this.entries.set(normalizePath(path), makeEntry(path, "symlink", 0));
  }

  private ensureParent(path: string): void {
    const parent = parentDir(path);
    if (!this.entries.has(parent)) this.addDirectory(parent);
  }
}

function normalizePath(path: string): string {
  if (path === "/") return path;
  return path.replace(/\/+$/, "");
}

function parentDir(path: string): string {
  const normalized = normalizePath(path);
  if (normalized === "/") return "/";
  const slash = normalized.lastIndexOf("/");
  return slash <= 0 ? "/" : normalized.slice(0, slash);
}

function basename(path: string): string {
  const normalized = normalizePath(path);
  if (normalized === "/") return "";
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

function makeEntry(
  path: string,
  type: "file" | "directory" | "symlink",
  size: number,
): FakeEntry {
  const normalized = normalizePath(path);
  return {
    path: normalized,
    name: basename(normalized),
    type,
    mimeType: "application/octet-stream",
    size,
    createdAt: 0,
    updatedAt: 0,
  };
}

async function createBillingUser(options: {
  workspaceBytes: number;
  maxFileBytes: number;
}): Promise<string> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);

  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const db = drizzle(env.liaoran_control, { schema: control });
  await db
    .update(control.userEntitlements)
    .set({
      plan: "free",
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      quotaOverrideJson: JSON.stringify({
        workspaceBytes: options.workspaceBytes,
        maxFileBytes: options.maxFileBytes,
      }),
      updatedAt: NOW,
    })
    .where(eq(control.userEntitlements.userId, userId));

  return userId;
}

describe("workspace quota projection", () => {
  it("blocks oversized single files before workspace capacity checks", () => {
    expect(
      evaluateWorkspaceWriteQuota({
        incomingBytes: 6,
        oldBytes: 0,
        totalBytes: 0,
        workspaceBytesLimit: 100,
        maxFileBytes: 5,
      }),
    ).toEqual({ ok: false, code: "workspace_file_too_large" });
  });

  it("blocks writes that project the workspace over capacity", () => {
    expect(
      evaluateWorkspaceWriteQuota({
        incomingBytes: 11,
        oldBytes: 0,
        totalBytes: 90,
        workspaceBytesLimit: 100,
        maxFileBytes: 20,
      }),
    ).toEqual({ ok: false, code: "workspace_capacity_exceeded" });
  });

  it("strictly blocks projected totals over capacity", () => {
    expect(
      evaluateWorkspaceWriteQuota({
        incomingBytes: 20,
        oldBytes: 20,
        totalBytes: 150,
        workspaceBytesLimit: 100,
        maxFileBytes: 50,
      }),
    ).toEqual({ ok: false, code: "workspace_capacity_exceeded" });
  });

  it("allows smaller overwrites when the projected total returns under capacity", () => {
    expect(
      evaluateWorkspaceWriteQuota({
        incomingBytes: 10,
        oldBytes: 60,
        totalBytes: 150,
        workspaceBytesLimit: 100,
        maxFileBytes: 50,
      }),
    ).toEqual({ ok: true, projectedTotalBytes: 100 });
  });

  it("applies the file size gate to the largest incoming file, not total incoming bytes", () => {
    expect(
      evaluateWorkspaceWriteQuota({
        incomingBytes: 120,
        oldBytes: 0,
        totalBytes: 0,
        workspaceBytesLimit: 200,
        maxFileBytes: 100,
        maxIncomingFileBytes: 60,
      }),
    ).toEqual({ ok: true, projectedTotalBytes: 120 });
  });

  it("blocks copy batches when any incoming file exceeds the file size limit", () => {
    expect(
      evaluateWorkspaceWriteQuota({
        incomingBytes: 120,
        oldBytes: 0,
        totalBytes: 0,
        workspaceBytesLimit: 200,
        maxFileBytes: 100,
        maxIncomingFileBytes: 101,
      }),
    ).toEqual({ ok: false, code: "workspace_file_too_large" });
  });
});

describe("assertCanWriteWorkspaceFile", () => {
  it("throws BillingLimitError for oversized single files", async () => {
    const userId = await createBillingUser({
      workspaceBytes: 100,
      maxFileBytes: 5,
    });
    const workspace = new FakeWorkspace({}, 0);

    await expect(
      assertCanWriteWorkspaceFile({
        env,
        userId,
        workspace,
        path: "/uploads/large.bin",
        incomingBytes: 6,
        now: NOW,
      }),
    ).rejects.toMatchObject({
      name: "BillingLimitError",
      code: "workspace_file_too_large",
      details: expect.objectContaining({
        userId,
        path: "/uploads/large.bin",
        incomingBytes: 6,
        maxFileBytes: 5,
      }),
    } satisfies Partial<BillingLimitError>);
  });

  it("throws BillingLimitError when projected workspace capacity is exceeded", async () => {
    const userId = await createBillingUser({
      workspaceBytes: 100,
      maxFileBytes: 20,
    });
    const workspace = new FakeWorkspace({}, 95);

    await expect(
      assertCanWriteWorkspaceFile({
        env,
        userId,
        workspace,
        path: "/uploads/growth.bin",
        incomingBytes: 10,
        now: NOW,
      }),
    ).rejects.toMatchObject({
      name: "BillingLimitError",
      code: "workspace_capacity_exceeded",
      details: expect.objectContaining({
        userId,
        path: "/uploads/growth.bin",
        incomingBytes: 10,
        totalBytes: 95,
        workspaceBytesLimit: 100,
      }),
    } satisfies Partial<BillingLimitError>);
  });

  it("allows same-size overwrites while total usage is already over capacity", async () => {
    const userId = await createBillingUser({
      workspaceBytes: 100,
      maxFileBytes: 50,
    });
    const workspace = new FakeWorkspace(
      {
        "/notes/full.md": { type: "file", size: 20 },
      },
      150,
    );

    await expect(
      assertCanWriteWorkspaceFile({
        env,
        userId,
        workspace,
        path: "/notes/full.md",
        incomingBytes: 20,
        now: NOW,
      }),
    ).resolves.toMatchObject({
      projectedTotalBytes: 150,
      oldBytes: 20,
      totalBytes: 150,
    });
  });

  it("allows smaller overwrites while total usage is already over capacity", async () => {
    const userId = await createBillingUser({
      workspaceBytes: 100,
      maxFileBytes: 50,
    });
    const workspace = new FakeWorkspace(
      {
        "/notes/full.md": { type: "file", size: 20 },
      },
      150,
    );

    await expect(
      assertCanWriteWorkspaceFile({
        env,
        userId,
        workspace,
        path: "/notes/full.md",
        incomingBytes: 10,
        now: NOW,
      }),
    ).resolves.toMatchObject({
      projectedTotalBytes: 140,
      oldBytes: 20,
      totalBytes: 150,
    });
  });

  it("wraps invalid quota configuration as BillingLimitError", async () => {
    const userId = await createBillingUser({
      workspaceBytes: 100,
      maxFileBytes: 50,
    });
    const workspace = new FakeWorkspace({}, 0);

    await expect(
      assertCanWriteWorkspaceFile({
        env: {
          ...env,
          BILLING_PLAN_QUOTAS_JSON: "{",
        },
        userId,
        workspace,
        path: "/notes/new.md",
        incomingBytes: 1,
        now: NOW,
      }),
    ).rejects.toMatchObject({
      name: "BillingLimitError",
      code: "billing_config_invalid",
      details: expect.objectContaining({ userId }),
    } satisfies Partial<BillingLimitError>);
  });

  it("wraps inconsistent workspace size metadata as BillingLimitError", async () => {
    const userId = await createBillingUser({
      workspaceBytes: 100,
      maxFileBytes: 50,
    });
    const workspace = new FakeWorkspace(
      {
        "/notes/full.md": { type: "file", size: 50 },
      },
      10,
    );

    await expect(
      assertCanWriteWorkspaceFile({
        env,
        userId,
        workspace,
        path: "/notes/full.md",
        incomingBytes: 0,
        now: NOW,
      }),
    ).rejects.toMatchObject({
      name: "BillingLimitError",
      code: "billing_entitlement_unavailable",
      details: expect.objectContaining({
        userId,
        path: "/notes/full.md",
        incomingBytes: 0,
        oldBytes: 50,
        totalBytes: 10,
      }),
    } satisfies Partial<BillingLimitError>);
  });
});

describe("measureWorkspaceCopyQuota", () => {
  it("subtracts overwritten destination bytes before capacity evaluation", async () => {
    const workspace = new FakeWorkspace({
      "/src": { type: "directory" },
      "/src/a.txt": { type: "file", size: 60 },
      "/src/nested": { type: "directory" },
      "/src/nested/b.txt": { type: "file", size: 50 },
      "/dest": { type: "directory" },
      "/dest/a.txt": { type: "file", size: 10 },
    });

    const sizing = await measureWorkspaceCopyQuota({
      workspace,
      sourcePath: "/src",
      destinationPath: "/dest",
    });

    expect(sizing).toEqual({
      sourceBytes: 110,
      maxIncomingFileBytes: 60,
      overwrittenBytes: 10,
      incomingBytes: 110,
      oldBytes: 10,
    });
    expect(
      evaluateWorkspaceWriteQuota({
        incomingBytes: sizing.incomingBytes,
        oldBytes: sizing.oldBytes,
        totalBytes: 95,
        workspaceBytesLimit: 100,
        maxFileBytes: 1_000,
      }),
    ).toEqual({ ok: false, code: "workspace_capacity_exceeded" });
  });

  it("measures file copy against the exact destination path", async () => {
    const workspace = new FakeWorkspace({
      "/src.txt": { type: "file", size: 80 },
      "/dest": { type: "directory" },
      "/dest/src.txt": { type: "file", size: 70 },
    });

    await expect(
      measureWorkspaceCopyQuota({
        workspace,
        sourcePath: "/src.txt",
        destinationPath: "/dest",
      }),
    ).resolves.toEqual({
      sourceBytes: 80,
      maxIncomingFileBytes: 80,
      overwrittenBytes: 0,
      incomingBytes: 80,
      oldBytes: 0,
    });
  });

  it("measures source symlinks as zero-byte copies", async () => {
    const workspace = new FakeWorkspace({
      "/large.bin": { type: "file", size: 1_000 },
      "/large-link": { type: "symlink" },
    });

    await expect(
      measureWorkspaceCopyQuota({
        workspace,
        sourcePath: "/large-link",
        destinationPath: "/copy-link",
      }),
    ).resolves.toEqual({
      sourceBytes: 0,
      maxIncomingFileBytes: 0,
      overwrittenBytes: 0,
      incomingBytes: 0,
      oldBytes: 0,
    });
  });
});
