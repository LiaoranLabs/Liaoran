import { describe, expect, it } from "vitest";
import { sandboxKeyForProject } from "../src/agent/sandbox/provision";
import {
  HYDRATE_MARKER,
  assertContainerBrowsePath,
  containerExportGuard,
  ensureHydrated,
} from "../src/agent/sandbox/staging";

function memSandbox() {
  const files = new Map<string, string | Uint8Array>();
  return {
    files,
    readFile: async (p: string) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT ${p}`);
      return { content: typeof v === "string" ? v : new TextDecoder().decode(v) };
    },
    writeFile: async (p: string, c: string | Uint8Array) => {
      files.set(p, c);
    },
    mkdir: async () => {},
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

describe("ensureHydrated", () => {
  const src = {
    readWorkspaceFile: async (p: string) =>
      p === "/projects/acme/notes.md" ? new TextEncoder().encode("hi") : null,
    listWorkspaceDir: async (p: string) =>
      p === "/projects/acme/" ? ["/projects/acme/notes.md"] : [],
    projectDir: "/projects/acme/",
    attachmentPaths: [] as string[],
    maxFileBytes: 1024,
    maxTotalBytes: 4096,
  };

  it("copies the project dir under /workspace/project and stamps the marker", async () => {
    const sb = memSandbox();
    const report = await ensureHydrated(sb, src);
    expect(report.hydrated).toBe(true);
    expect(report.files).toBe(1);
    expect(sb.files.has("/workspace/project/notes.md")).toBe(true);
    expect(sb.files.has(HYDRATE_MARKER)).toBe(true);
  });

  it("is a no-op when the marker exists (idempotent across wakes)", async () => {
    const sb = memSandbox();
    sb.files.set(HYDRATE_MARKER, "1");
    const report = await ensureHydrated(sb, src);
    expect(report.hydrated).toBe(false);
    expect(sb.files.has("/workspace/project/notes.md")).toBe(false);
  });

  it("copies attachments under /workspace/attachments", async () => {
    const sb = memSandbox();
    const report = await ensureHydrated(sb, {
      ...src,
      projectDir: null,
      attachmentPaths: ["/projects/acme/notes.md"],
    });
    expect(report.files).toBe(1);
    expect(sb.files.has("/workspace/attachments/notes.md")).toBe(true);
  });

  it("skips files over maxFileBytes", async () => {
    const sb = memSandbox();
    const report = await ensureHydrated(sb, {
      ...src,
      maxFileBytes: 1, // "hi" is 2 bytes
    });
    expect(report.skippedTooLarge).toBe(1);
    expect(sb.files.has("/workspace/project/notes.md")).toBe(false);
  });
});
