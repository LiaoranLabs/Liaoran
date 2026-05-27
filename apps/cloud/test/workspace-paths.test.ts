import { describe, expect, it } from "vitest";
import {
  assertAbsolutePath,
  resolveProjectPath,
  withTrailingSlash,
} from "../src/agent/workspace-paths";

describe("withTrailingSlash", () => {
  it("normalizes project workspace prefixes", () => {
    expect(withTrailingSlash("/projects/alpha")).toBe("/projects/alpha/");
    expect(withTrailingSlash("/projects/alpha/")).toBe("/projects/alpha/");
  });
});

describe("resolveProjectPath", () => {
  it("treats relative-looking paths as project-relative", () => {
    expect(resolveProjectPath("/projects/alpha", "foo.md")).toBe(
      "/projects/alpha/foo.md",
    );
  });

  it("strips leading slashes from project-relative paths", () => {
    expect(resolveProjectPath("/projects/alpha", "/foo.md")).toBe(
      "/projects/alpha/foo.md",
    );
  });

  it("preserves already-absolute paths under the workspace prefix", () => {
    expect(resolveProjectPath("/projects/alpha", "/projects/alpha/foo.md")).toBe(
      "/projects/alpha/foo.md",
    );
  });

  it("does not assume project directories live under /projects/<uuid>", () => {
    expect(resolveProjectPath("/clients/acme/work", "notes.md")).toBe(
      "/clients/acme/work/notes.md",
    );
  });
});

describe("assertAbsolutePath", () => {
  it("allows absolute paths", () => {
    expect(() => assertAbsolutePath("/notes/today.md", "write")).not.toThrow();
  });

  it("rejects relative write paths before they reach the workspace layer", () => {
    expect(() => assertAbsolutePath("notes/today.md", "write")).toThrow(
      "EINVAL: write requires an absolute path starting with '/'",
    );
  });
});
