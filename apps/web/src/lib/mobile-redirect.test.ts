import { describe, expect, it } from "vitest";
import { getLandingCtaHref } from "./landing-cta";
import { getMobileWebRedirectUrl, isMobileViewport } from "./mobile-redirect";

describe("viewport-based RNW routing", () => {
  it("uses CSS viewport widths below 1024 and rejects unavailable measurements", () => {
    for (const width of [320, 390, 768, 1023, 1023.5]) {
      expect(isMobileViewport(width), String(width)).toBe(true);
    }
    for (const width of [0, -1, 1024, 1280, NaN, Infinity]) {
      expect(isMobileViewport(width), String(width)).toBe(false);
    }
  });

  it("preserves deep links, queries and fragments when entering RNW", () => {
    expect(getMobileWebRedirectUrl(
      "https://liaoran.com/projects/project-1?view=board#task-1", 768,
    )).toBe("https://m.liaoran.com/projects/project-1?view=board#task-1");
    expect(getMobileWebRedirectUrl("https://liaoran.com/inbox", 390)).toBe(
      "https://m.liaoran.com/inbox",
    );
  });

  it("leaves wide windows, local development and direct RNW visits in place", () => {
    expect(getMobileWebRedirectUrl("https://liaoran.com/today", 1024)).toBeNull();
    for (const href of [
      "http://localhost:5173/today",
      "https://local.liaoran.com/today",
      "https://m.liaoran.com/today",
      "https://evil.example/today",
      "/today",
    ]) {
      expect(getMobileWebRedirectUrl(href, 390), href).toBeNull();
    }
  });

  it("preserves landing, login, API, legal and shared routes without loops", () => {
    for (const path of [
      "/", "/download", "/login", "/login/?native=1", "/auth/callback?token=example",
      "/api/tasks", "/api/auth/access-token", "/legal/privacy", "/s/share-1",
      "/oauth/start/google", "/oauth/finish", "/signin/google",
      "/agents/user-workspace/user-1", "/artifacts/task-1/file", "/health",
      "/assets/index.js", "/assets/icon.png",
    ]) {
      expect(getMobileWebRedirectUrl(`https://liaoran.com${path}`, 390), path)
        .toBeNull();
    }
    expect(getMobileWebRedirectUrl("https://liaoran.com/settings/billing", 390))
      .toBe("https://m.liaoran.com/settings/billing");
  });

  it("keeps the destination host fixed for double-slash paths", () => {
    const href = getMobileWebRedirectUrl("https://liaoran.com//evil.example/inbox", 390);
    expect(new URL(href!).origin).toBe("https://m.liaoran.com");
  });

  it("routes signed-in landing entry by width while keeping sign-in canonical", () => {
    const visitor = { hostname: "liaoran.com", viewportWidth: 768 };
    expect(getLandingCtaHref({ ...visitor, isSignedIn: false })).toBe("/login");
    expect(getLandingCtaHref({ ...visitor, isSignedIn: true })).toBe(
      "https://m.liaoran.com/",
    );
    expect(getLandingCtaHref({
      ...visitor, viewportWidth: 1024, isSignedIn: true,
    })).toBe("/today");
    expect(getLandingCtaHref({
      ...visitor, hostname: "localhost", isSignedIn: true,
    })).toBe("/today");
  });
});
