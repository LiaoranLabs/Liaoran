import { describe, expect, it } from "vitest";
import { parsePath, projectPath } from "../src/agent/workspace-paths";

describe("projectPath", () => {
  it("joins prefix + relative path", () => {
    expect(projectPath("abc", "foo.md")).toBe("/projects/abc/foo.md");
  });

  it("strips a leading slash from rel so the result has no double slash", () => {
    expect(projectPath("abc", "/foo.md")).toBe("/projects/abc/foo.md");
  });

  it("handles nested rel paths", () => {
    expect(projectPath("abc", "uploads/task1/x.png")).toBe(
      "/projects/abc/uploads/task1/x.png",
    );
  });

  it("returns just the project root when rel is empty", () => {
    expect(projectPath("abc", "")).toBe("/projects/abc/");
  });

  it("returns just the project root when rel is '/'", () => {
    expect(projectPath("abc", "/")).toBe("/projects/abc/");
  });
});

describe("parsePath", () => {
  it("matches /projects/<uuid>/<rel> and returns the projectId + rel", () => {
    expect(
      parsePath("/projects/11111111-1111-1111-1111-111111111111/foo.md"),
    ).toEqual({
      kind: "project",
      projectId: "11111111-1111-1111-1111-111111111111",
      rel: "foo.md",
    });
  });

  it("returns rel='' for the project root path", () => {
    expect(
      parsePath("/projects/11111111-1111-1111-1111-111111111111/"),
    ).toEqual({
      kind: "project",
      projectId: "11111111-1111-1111-1111-111111111111",
      rel: "",
    });
  });

  it("preserves nested rel paths", () => {
    expect(
      parsePath(
        "/projects/11111111-1111-1111-1111-111111111111/dir/sub/file.txt",
      ),
    ).toEqual({
      kind: "project",
      projectId: "11111111-1111-1111-1111-111111111111",
      rel: "dir/sub/file.txt",
    });
  });

  it("returns null for paths outside the /projects/ namespace", () => {
    expect(parsePath("/scratch/abc/foo.md")).toBeNull();
    expect(parsePath("/foo.md")).toBeNull();
    expect(parsePath("/")).toBeNull();
  });

  it("returns null when the second segment is not a uuid", () => {
    expect(parsePath("/projects/not-a-uuid/foo.md")).toBeNull();
    expect(parsePath("/projects//foo.md")).toBeNull();
  });

  it("preserves dotdot sequences in rel — path normalization is the workspace layer's job, not this router's", () => {
    expect(
      parsePath(
        "/projects/11111111-1111-1111-1111-111111111111/../other/file.md",
      ),
    ).toEqual({
      kind: "project",
      projectId: "11111111-1111-1111-1111-111111111111",
      rel: "../other/file.md",
    });
  });

  it("returns null for relative-looking inputs", () => {
    expect(parsePath("projects/abc/foo.md")).toBeNull();
  });
});
