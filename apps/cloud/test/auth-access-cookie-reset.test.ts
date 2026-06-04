import { describe, expect, it } from "vitest";
import { shouldClearAccessTokenForAuthPath } from "../src/routes/auth";

describe("access token reset on auth transitions", () => {
  it.each([
    "/api/auth/sign-in/email",
    "/api/auth/sign-up/email",
    "/api/auth/sign-in/social",
    "/api/auth/callback/github",
    "/api/auth/sign-out",
  ])("clears the access cookie on %s", (pathname) => {
    expect(shouldClearAccessTokenForAuthPath(pathname)).toBe(true);
  });

  it.each([
    "/api/auth/session",
    "/api/auth/get-session",
    "/api/auth-modes",
    "/api/auth/mobile-session-token",
  ])("keeps the access cookie on non-transition path %s", (pathname) => {
    expect(shouldClearAccessTokenForAuthPath(pathname)).toBe(false);
  });
});
