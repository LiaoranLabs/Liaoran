import { describe, expect, it } from "vitest";
import { isSafeInternalHref } from "./internal-href";

describe("safe internal navigation", () => {
  it.each([
    "/",
    "/inbox",
    "/settings/spaces#invitations",
    "/filters?view=today#saved",
    "/projects/My%20Project",
    "/workspace?path=%2Fnotes%2FMy%20Report.md",
  ])("keeps ordinary app links internal: %s", (href) => {
    expect(isSafeInternalHref(href)).toBe(true);
  });

  it.each([
    undefined,
    null,
    42,
    "",
    "inbox",
    "https://evil.example/path",
    "javascript:alert(1)",
    "//evil.example/path",
    "///evil.example/path",
    "/\\evil.example/path",
    "\\/evil.example/path",
    "\\\\evil.example/path",
    "/%5cevil.example/path",
    "/%2fevil.example/path",
    "/%252fevil.example/path",
    "/%255cevil.example/path",
    "/%09/evil.example/path",
    "/%250a/evil.example/path",
    "/\t/evil.example/path",
    "/\n/evil.example/path",
    "/\r/evil.example/path",
    "/%00evil.example/path",
    "/%7fevil.example/path",
    "/parent/..//evil.example/path",
    "/%",
  ])("excludes unsafe or external navigation: %s", (href) => {
    expect(isSafeInternalHref(href)).toBe(false);
  });
});
