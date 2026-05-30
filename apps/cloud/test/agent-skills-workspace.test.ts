import { describe, expect, it } from "vitest";

import {
  SKILLS_ROOT,
  buildSkillsContext,
  formatLoadedSkill,
  loadSkill,
} from "../src/services/agent-skills";

type EntryType = "file" | "directory" | "symlink";
type Entry = { path: string; name: string; type: EntryType };

class FakeWorkspace {
  private readonly files = new Map<string, string>();
  private readonly dirs = new Set<string>(["/"]);

  async readFile(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }

  async writeFile(path: string, content: string): Promise<void> {
    await this.mkdir(parentDir(path), { recursive: true });
    this.files.set(path, content);
  }

  async mkdir(path: string, opts?: { recursive?: boolean }): Promise<void> {
    if (!opts?.recursive && !this.dirs.has(parentDir(path))) {
      throw new Error(`ENOENT: ${parentDir(path)}`);
    }
    let current = "";
    for (const part of path.split("/").filter(Boolean)) {
      current += `/${part}`;
      this.dirs.add(current);
    }
  }

  async readDir(path: string): Promise<Entry[]> {
    if (!this.dirs.has(path)) throw new Error(`ENOENT: ${path}`);
    const prefix = path === "/" ? "/" : `${path.replace(/\/+$/, "")}/`;
    const entries = new Map<string, Entry>();
    for (const dir of this.dirs) {
      if (dir === path || !dir.startsWith(prefix)) continue;
      const rest = dir.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      entries.set(dir, { path: dir, name: basename(dir), type: "directory" });
    }
    for (const file of this.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      entries.set(file, { path: file, name: basename(file), type: "file" });
    }
    return [...entries.values()].sort((a, b) => a.path.localeCompare(b.path));
  }
}

function parentDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? "";
}

describe("agent skills workspace storage", () => {
  it("builds an index from directory and flat markdown skills under /.liaoran/skills without injecting bodies", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile(
      "/.liaoran/skills/tdd/SKILL.md",
      [
        "---",
        "name: test-driven-development",
        'description: "Use before implementation"',
        "---",
        "",
        "# Test Driven Development",
        "Write the test first.",
      ].join("\n"),
    );
    await workspace.writeFile(
      "/.liaoran/skills/review.md",
      [
        "---",
        "name: code-review",
        "description: Review for regressions",
        "when_to_use: Before merging",
        "---",
        "",
        "# Code Review",
        "Lead with findings.",
      ].join("\n"),
    );

    const context = await buildSkillsContext(workspace, {
      budgetChars: 1600,
      limit: 3,
    });

    expect(context).toContain(`Local skills are stored in ${SKILLS_ROOT}`);
    expect(context).toContain("- code-review: Review for regressions");
    expect(context).toContain("(file: /.liaoran/skills/review.md");
    expect(context).toContain("when to use: Before merging");
    expect(context).toContain(
      "- test-driven-development: Use before implementation",
    );
    expect(context).toContain("(file: /.liaoran/skills/tdd/SKILL.md)");
    expect(context).not.toContain("Lead with findings.");
    expect(context).not.toContain("Write the test first.");
  });

  it("uses YAML block scalar descriptions in the skills index", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile(
      "/.liaoran/skills/autoplan/SKILL.md",
      [
        "---",
        "name: autoplan",
        "description: |",
        "  Create an execution plan",
        "  before touching code.",
        "---",
        "",
        "# Autoplan",
      ].join("\n"),
    );

    const context = await buildSkillsContext(workspace);

    expect(context).toContain(
      "- autoplan: Create an execution plan\nbefore touching code.",
    );
    expect(context).not.toContain("- autoplan: |");
  });

  it("loads a selected skill body by name for invoke_skills", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile(
      "/.liaoran/skills/tdd/SKILL.md",
      [
        "---",
        "name: test-driven-development",
        'description: "Use before implementation"',
        "---",
        "",
        "# Test Driven Development",
        "Write the test first.",
      ].join("\n"),
    );

    const skill = await loadSkill(workspace, "test-driven-development");

    expect(skill).not.toBeNull();
    expect(skill?.path).toBe("/.liaoran/skills/tdd/SKILL.md");
    expect(skill?.baseDir).toBe("/.liaoran/skills/tdd");
    expect(skill?.content).toContain("Write the test first.");
    expect(formatLoadedSkill(skill!)).toContain("<skill>");
    expect(formatLoadedSkill(skill!)).toContain(
      "<path>/.liaoran/skills/tdd/SKILL.md</path>",
    );
  });

  it("returns no runtime context when /.liaoran/skills is empty", async () => {
    const context = await buildSkillsContext(new FakeWorkspace());

    expect(context).toBe("");
  });
});
