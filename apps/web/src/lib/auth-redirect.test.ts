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
    expect(getSocialAuthCallbackURL({ redirectTo }, 1440)).toBe("/inbox");
  });

  it("falls back to inbox for direct login entry or invalid state", () => {
    expect(getPostAuthDestination(undefined)).toBe("/inbox");
    expect(getPostAuthDestination({})).toBe("/inbox");
    expect(getPostAuthDestination({ redirectTo: "filters" })).toBe("/inbox");
    expect(getPostAuthDestination({ redirectTo: "//evil.example" })).toBe(
      "/inbox",
    );
  });

  it("routes narrow browser social auth callbacks to RNW", () => {
    expect(getSocialAuthCallbackURL({ redirectTo: "/filters" }, 390)).toBe(
      "https://m.liaoran.com/auth/callback",
    );
    expect(getSocialAuthCallbackURL(undefined, 768)).toBe(
      "https://m.liaoran.com/auth/callback",
    );
  });

  it.each([390, 1440])("uses the trusted native callback at width %i", (width) => {
    expect(
      getSocialAuthCallbackURL(
        undefined,
        width,
        "?native=1&callbackURL=liaoran%3A%2F%2Fauth%2Fcallback",
      ),
    ).toBe("liaoran://auth/callback");
  });

  it("ignores untrusted callbackURL query params", () => {
    expect(
      getSocialAuthCallbackURL(
        { redirectTo: "/filters" },
        1440,
        "?native=1&callbackURL=https%3A%2F%2Fevil.example%2Fcallback",
      ),
    ).toBe("/filters");
  });

  it("escapes stale service-worker apex auth callbacks in narrow windows", () => {
    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://liaoran.com",
        pathname: "/auth/callback",
        search: "?token=tok-1&userId=user-1",
        viewportWidth: 390,
      }),
    ).toBe("https://m.liaoran.com/auth/callback?token=tok-1&userId=user-1");
    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://liaoran.com",
        pathname: "/auth/callback",
        viewportWidth: 768,
      }),
    ).toBe("https://m.liaoran.com/auth/callback");
    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://liaoran.com",
        pathname: "/auth/callback",
        viewportWidth: 1024,
      }),
    ).toBeNull();
    expect(
      getMobileWebAuthCallbackFallbackURL({
        origin: "https://m.liaoran.com",
        pathname: "/auth/callback",
        viewportWidth: 390,
      }),
    ).toBeNull();
  });

  it("keeps wide browser social auth on the requested in-app destination", () => {
    expect(getSocialAuthCallbackURL({ redirectTo: "/filters" }, 1024)).toBe(
      "/filters",
    );
    expect(getSocialAuthCallbackURL(undefined, 1440)).toBe("/inbox");
  });

  it("keeps narrow development windows on their own auth host", () => {
    expect(getSocialAuthCallbackURL(
      { redirectTo: "/filters" }, 390, "", "http://localhost:5173",
    )).toBe("/filters");
  });
});
