import { describe, expect, it } from "vitest";
import { sandboxKeyForProject } from "../src/agent/sandbox/provision";
import {
  PROVISION_MARKER,
  assertContainerBrowsePath,
  containerExportGuard,
  ensureProvisioned,
} from "../src/agent/sandbox/staging";

function memSandbox() {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  return {
    files,
    dirs,
    readFile: async (p: string) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT ${p}`);
      return { content: v };
    },
    writeFile: async (p: string, c: string) => {
      files.set(p, c);
    },
    mkdir: async (p: string) => {
      dirs.add(p);
    },
  };
}

describe("sandboxKeyForProject", () => {
  it("is deterministic, user-scoped, and fits the SDK's 63-char id cap", async () => {
    const a = await sandboxKeyForProject("u1", "p1");
    expect(a).toBe(await sandboxKeyForProject("u1", "p1"));
    expect(a).not.toBe(await sandboxKeyForProject("u2", "p1"));
    expect(a).not.toBe(await sandboxKeyForProject("u1", "p2"));
    expect(a).toMatch(/^wb-[0-9a-f]{56}$/);
    // Real-world ids (32-char userId + 36-char project UUID) blew the
    // 63-char SDK cap when concatenated raw — the digest must not.
    const long = await sandboxKeyForProject(
      "1fCI1ZUC7nBCjs7NyvkspIYvuf0p8w06",
      "0b53c8e2-7c50-4a3d-9f5e-0123456789ab",
    );
    expect(long.length).toBeLessThanOrEqual(63);
  });
});

describe("container path guards", () => {
  it("accepts /workspace paths and rejects escapes", () => {
    expect(() => containerExportGuard("/workspace/out.csv")).not.toThrow();
    expect(() => containerExportGuard("/etc/passwd")).toThrow();
    expect(() => containerExportGuard("/workspace/../etc/passwd")).toThrow();
  });

  it("browse guard additionally accepts /workspace itself", () => {
    expect(() => assertContainerBrowsePath("/workspace")).not.toThrow();
    expect(() => assertContainerBrowsePath("/workspace/sub")).not.toThrow();
    expect(() => assertContainerBrowsePath("/etc")).toThrow();
  });
});

describe("ensureProvisioned", () => {
  it("creates the default working dir and mints the marker on a fresh disk", async () => {
    const sb = memSandbox();
    const report = await ensureProvisioned(sb);
    expect(report.provisioned).toBe(true);
    expect(sb.dirs.has("/workspace/project")).toBe(true);
    expect(sb.files.has(PROVISION_MARKER)).toBe(true);
  });

  it("no-ops when the marker exists (e.g. after a snapshot restore)", async () => {
    const sb = memSandbox();
    sb.files.set(PROVISION_MARKER, "2026-01-01T00:00:00.000Z");
    const report = await ensureProvisioned(sb);
    expect(report.provisioned).toBe(false);
    expect(sb.dirs.size).toBe(0);
    // The restored disk (marker included) is untouched.
    expect(sb.files.get(PROVISION_MARKER)).toBe("2026-01-01T00:00:00.000Z");
  });
});
