import { describe, expect, it } from "vitest";
import { sandboxKeyForUser } from "../src/agent/sandbox/provision";

describe("sandboxKeyForUser", () => {
  it("is deterministic, user-scoped, and fits the SDK's 63-char id cap", async () => {
    const a = await sandboxKeyForUser("u1");
    expect(a).toBe(await sandboxKeyForUser("u1"));
    expect(a).not.toBe(await sandboxKeyForUser("u2"));
    expect(a).toMatch(/^wb-[0-9a-f]{56}$/);
  });
});
