import { describe, expect, it } from "vitest";

import {
  getMobileWebAuthCallbackFallbackURL,
  getPostAuthDestination,
  getRequestedPath,
  getSocialAuthCallbackURL,
} from "./auth-redirect";

describe("auth redirect helpers", () => {
  it("preserves the full requested path for protected deep links", () => {
    expect(getRequestedPath("/filters", "?view=today", "#saved")).toBe(
      "/filters?view=today#saved",
    );
  });

  it("returns the preserved protected destination after auth", () => {
    expect(getPostAuthDestination({ redirectTo: "/filters" })).toBe("/filters");
  });

  it.each([
    "/\\evil.example",
    "/%5cevil.example",
    "/%2fevil.example",
    "/%252fevil.example",
    "/%09/evil.example",
    "/\n/evil.example",
  ])("rejects disguised external post-auth destinations: %s", (redirectTo) => {
    expect(getPostAuthDestination({ redirectTo })).toBe("/inbox");
    expect(getSocialAuthCallbackURL({ redirectTo }, "desktop")).toBe("/inbox");
  });

  it("falls back to inbox for direct login entry or invalid state", () => {
    expect(getPostAuthDestination(undefined)).toBe("/inbox");
    expect(getPostAuthDestination({})).toBe("/inbox");
    expect(getPostAuthDestination({ redirectTo: "filters" })).toBe("/inbox");
    expect(getPostAuthDestination({ redirectTo: "//evil.example" })).toBe(
      "/inbox",
    );
  });

  it("keeps mobile browser social auth callbacks on the apex auth host", () => {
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

  it("uses the trusted native callback for app browser fallback login", () => {
    const iphone =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(
      getSocialAuthCallbackURL(
        undefined,
        iphone,
        "?native=1&callbackURL=liaoran%3A%2F%2Fauth%2Fcallback",
      ),
    ).toBe("liaoran://auth/callback");
  });

  it("ignores untrusted callbackURL query params", () => {
    const desktop =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
    expect(
      getSocialAuthCallbackURL(
        { redirectTo: "/filters" },
        desktop,
        "?native=1&callbackURL=https%3A%2F%2Fevil.example%2Fcallback",
      ),
    ).toBe("/filters");
  });

  it("escapes stale service-worker apex auth callbacks on mobile", () => {
    const iphone =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
    const desktop =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://liaoran.com",
        pathname: "/auth/callback",
        search: "?token=tok-1&userId=user-1",
        userAgent: iphone,
      }),
    ).toBe("https://m.liaoran.com/auth/callback?token=tok-1&userId=user-1");
    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://liaoran.com",
        pathname: "/auth/callback",
        userAgent: iphone,
      }),
    ).toBe("https://m.liaoran.com/auth/callback");
    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://liaoran.com",
        pathname: "/auth/callback",
        userAgent: desktop,
      }),
    ).toBeNull();
    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://m.liaoran.com",
        pathname: "/auth/callback",
        userAgent: iphone,
      }),
    ).toBeNull();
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
