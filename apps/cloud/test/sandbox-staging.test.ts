import { describe, expect, it } from "vitest";
import { sandboxKeyForProject } from "../src/agent/sandbox/provision";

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
