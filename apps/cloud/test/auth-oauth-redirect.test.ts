import { describe, expect, it } from "vitest";
import { appendSessionToOAuthRedirect } from "../src/lib/auth-server";

describe("appendSessionToOAuthRedirect", () => {
  it("adds bearer payloads to native OAuth callbacks", () => {
    expect(
      appendSessionToOAuthRedirect(
        "liaoran://auth/callback",
        {},
        { token: "native-token", userId: "user-1" },
      ),
    ).toBe("liaoran://auth/callback?token=native-token&userId=user-1");
  });

  it("adds bearer payloads to trusted RNW OAuth callbacks", () => {
    expect(
      appendSessionToOAuthRedirect(
        "https://m.liaoran.com/auth/callback",
        {},
        { token: "web-token", userId: "user-2" },
      ),
    ).toBe("https://m.liaoran.com/auth/callback?token=web-token&userId=user-2");
  });

  it("does not add bearer payloads to arbitrary web redirects", () => {
    expect(
      appendSessionToOAuthRedirect(
        "https://m.liaoran.com/",
        {},
        { token: "web-token", userId: "user-2" },
      ),
    ).toBeUndefined();
    expect(
      appendSessionToOAuthRedirect(
        "https://evil.example/auth/callback",
        {},
        { token: "web-token", userId: "user-2" },
      ),
    ).toBeUndefined();
  });
});
