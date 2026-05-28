import { describe, expect, it } from "vitest";
import { getMobileSessionTokenPayload } from "../src/routes/auth";

describe("getMobileSessionTokenPayload", () => {
  it("returns the bearer token payload from a Better Auth session", () => {
    expect(
      getMobileSessionTokenPayload({
        session: { token: "session-token" },
        user: { id: "user-1" },
      }),
    ).toEqual({ token: "session-token", userId: "user-1" });
  });

  it("rejects missing session token or user id", () => {
    expect(
      getMobileSessionTokenPayload({
        session: {},
        user: { id: "user-1" },
      }),
    ).toBeNull();
    expect(
      getMobileSessionTokenPayload({
        session: { token: "session-token" },
        user: {},
      }),
    ).toBeNull();
  });
});
