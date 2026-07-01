import { describe, expect, it } from "vitest";
import { resolveWsAuthDecision } from "./ws-auth";

describe("resolveWsAuthDecision", () => {
  it("stops reconnecting when the access session refresh returns unauthenticated", async () => {
    await expect(
      resolveWsAuthDecision(async () => ({ session: null, expiresAt: null })),
    ).resolves.toBe("stop");
  });

  it("connects when an access session is available", async () => {
    await expect(
      resolveWsAuthDecision(async () => ({
        session: {
          user: {
            id: "user-1",
            email: "user@example.com",
            name: "User",
            image: null,
            admin: false,
          },
        },
        expiresAt: 1,
      })),
    ).resolves.toBe("connect");
  });

  it("retries later when the access session refresh fails transiently", async () => {
    await expect(
      resolveWsAuthDecision(async () => {
        throw new Error("network down");
      }),
    ).resolves.toBe("retry");
  });
});
