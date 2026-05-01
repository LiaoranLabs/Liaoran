import { describe, expect, it } from "vitest";

import { getPostAuthDestination, getRequestedPath } from "./auth-redirect";

describe("auth redirect helpers", () => {
  it("preserves the full requested path for protected deep links", () => {
    expect(getRequestedPath("/filters", "?view=today", "#saved")).toBe("/filters?view=today#saved");
  });

  it("returns the preserved protected destination after auth", () => {
    expect(getPostAuthDestination({ redirectTo: "/filters" })).toBe("/filters");
  });

  it("falls back to onboarding for direct login entry or invalid state", () => {
    expect(getPostAuthDestination(undefined)).toBe("/onboarding");
    expect(getPostAuthDestination({})).toBe("/onboarding");
    expect(getPostAuthDestination({ redirectTo: "filters" })).toBe("/onboarding");
    expect(getPostAuthDestination({ redirectTo: "//evil.example" })).toBe("/onboarding");
  });
});
