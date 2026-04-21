import { describe, expect, it } from "vitest";
import {
  detectSlashPrefix,
  filterSkills,
  replaceWithSkillName,
} from "./skill-slash-menu.helpers";

describe("detectSlashPrefix", () => {
  it("opens on a bare slash", () => {
    expect(detectSlashPrefix("/")).toEqual({ open: true, filter: "" });
  });

  it("opens with a partial name", () => {
    expect(detectSlashPrefix("/brain")).toEqual({ open: true, filter: "brain" });
  });

  it("closes once a space is typed", () => {
    expect(detectSlashPrefix("/brainstorm go")).toEqual({ open: false, filter: "" });
  });

  it("closes for plain text", () => {
    expect(detectSlashPrefix("hello")).toEqual({ open: false, filter: "" });
  });

  it("does not match inline slashes", () => {
    expect(detectSlashPrefix("hi /brain")).toEqual({ open: false, filter: "" });
  });

  it("lowercases the filter", () => {
    expect(detectSlashPrefix("/BrAiN")).toEqual({ open: true, filter: "brain" });
  });
});

describe("filterSkills", () => {
  const skills = [
    { name: "brainstorm" },
    { name: "code-review" },
    { name: "brief-me" },
  ];

  it("prefers prefix matches", () => {
    expect(filterSkills(skills, "br").map((s) => s.name)).toEqual([
      "brainstorm",
      "brief-me",
    ]);
  });

  it("falls back to substring when no prefix match", () => {
    expect(filterSkills(skills, "view").map((s) => s.name)).toEqual(["code-review"]);
  });

  it("returns all on empty filter", () => {
    expect(filterSkills(skills, "").length).toBe(3);
  });
});

describe("replaceWithSkillName", () => {
  it("replaces input with /name + trailing space", () => {
    expect(replaceWithSkillName("brainstorm")).toEqual({
      value: "/brainstorm ",
      cursor: 12,
    });
  });
});
