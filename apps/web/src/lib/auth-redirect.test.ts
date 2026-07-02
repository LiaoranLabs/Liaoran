import { describe, expect, it } from "vitest";

import {
  getPostAuthDestination,
  getRequestedPath,
  getSocialAuthCallbackURL,
} from "./auth-redirect";

describe("auth redirect helpers", () => {
  it("preserves the full requested path for protected deep links", () => {
    expect(getRequestedPath("/filters", "?view=today", "#saved")).toBe("/filters?view=today#saved");
  });

  it("returns the preserved protected destination after auth", () => {
    expect(getPostAuthDestination({ redirectTo: "/filters" })).toBe("/filters");
  });

  it("falls back to inbox for direct login entry or invalid state", () => {
    expect(getPostAuthDestination(undefined)).toBe("/inbox");
    expect(getPostAuthDestination({})).toBe("/inbox");
    expect(getPostAuthDestination({ redirectTo: "filters" })).toBe("/inbox");
    expect(getPostAuthDestination({ redirectTo: "//evil.example" })).toBe("/inbox");
  });

  it("sends mobile browsers to the m.liaoran.com callback after social auth", () => {
    const iphone =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    const android =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
    expect(getSocialAuthCallbackURL({ redirectTo: "/filters" }, iphone)).toBe(
      "https://m.liaoran.com/auth/callback",
    );
    expect(getSocialAuthCallbackURL(undefined, android)).toBe(
      "https://m.liaoran.com/auth/callback",
    );
  });

  it("keeps desktop social auth on the requested in-app destination", () => {
    const desktop =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
    expect(getSocialAuthCallbackURL({ redirectTo: "/filters" }, desktop)).toBe(
      "/filters",
    );
    expect(getSocialAuthCallbackURL(undefined, desktop)).toBe("/inbox");
  });
});
