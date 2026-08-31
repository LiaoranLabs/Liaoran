import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  createClearAccessTokenCookie,
  signAccessToken,
  verifyAccessToken,
} from "../src/lib/access-token";

describe("access token JWT", () => {
  it("round-trips the user and session claims", async () => {
    const token = await signAccessToken(
      env,
      {
        userId: "user-1",
        email: "user@test.local",
        name: "User One",
        sessionId: "session-1",
      },
      { now: 100 },
    );

    const claims = await verifyAccessToken(env, token, { now: 110 });

    expect(claims).toEqual({
      userId: "user-1",
      email: "user@test.local",
      name: "User One",
      admin: false,
      sessionId: "session-1",
      expiresAt: 100 + 10 * 60,
    });
  });

  it("round-trips the backoffice admin claim", async () => {
    const token = await signAccessToken(
      env,
      {
        userId: "admin-1",
        email: "admin@test.local",
        name: "Admin One",
        admin: true,
        sessionId: "session-admin",
      },
      { now: 100 },
    );

    const claims = await verifyAccessToken(env, token, { now: 110 });

    expect(claims.admin).toBe(true);
  });

  it("uses a dedicated cookie name for browser access tokens", () => {
    expect(ACCESS_TOKEN_COOKIE_NAME).toBe("liaoran_access");
  });

  it("creates an expired cookie for clearing stale browser access tokens", () => {
    const cookie = createClearAccessTokenCookie({ IS_DEV: "1" });

    expect(cookie).toContain(`${ACCESS_TOKEN_COOKIE_NAME}=`);
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Path=/");
  });

  it("rejects expired tokens", async () => {
    const token = await signAccessToken(
      env,
      {
        userId: "user-1",
        sessionId: "session-1",
      },
      { now: 100 },
    );

    await expect(
      verifyAccessToken(env, token, { now: 100 + 10 * 60 + 1 }),
    ).rejects.toThrow(/expired/i);
  });

  it("rejects tampered payloads", async () => {
    const token = await signAccessToken(
      env,
      {
        userId: "user-1",
        sessionId: "session-1",
      },
      { now: 100 },
    );
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}a.${signature}`;

    await expect(
      verifyAccessToken(env, tampered, { now: 110 }),
    ).rejects.toThrow(/signature/i);
  });
});
