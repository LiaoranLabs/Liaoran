import { describe, expect, it } from "vitest";

import {
  SKILLS_ROOT,
  buildSkillsPrimer,
  createWorkspaceSkillSource,
  type WorkspaceEntry,
} from "../src/agent/workspace-skills";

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

  async readDir(path: string): Promise<WorkspaceEntry[]> {
    if (!this.dirs.has(path)) throw new Error(`ENOENT: ${path}`);
    const prefix = path === "/" ? "/" : `${path.replace(/\/+$/, "")}/`;
    const entries = new Map<string, WorkspaceEntry>();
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

const TDD_SKILL = [
  "---",
  "name: test-driven-development",
  'description: "Use before implementation"',
  "---",
  "",
  "# Test Driven Development",
  "Write the test first.",
].join("\n");

function sourceOver(workspace: FakeWorkspace | null) {
  return createWorkspaceSkillSource(async () => workspace);
}

describe("workspace skill source", () => {
  it("lists directory and flat markdown skills under /.liaoran/skills", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile("/.liaoran/skills/tdd/SKILL.md", TDD_SKILL);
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

    const source = sourceOver(workspace);
    const descriptors = await source.list();
    const names = descriptors.map((d) => d.name).sort();

    expect(names).toEqual(["code-review", "test-driven-development"]);
    expect(
      descriptors.find((d) => d.name === "code-review")?.metadata?.whenToUse,
    ).toBe("Before merging");
  });

  it("builds a primer index without injecting skill bodies", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile("/.liaoran/skills/tdd/SKILL.md", TDD_SKILL);
    await workspace.writeFile(
      "/.liaoran/skills/review.md",
      [
        "---",
        "name: code-review",
        "description: Review for regressions",
        "when_to_use: Before merging",
        "---",
        "Lead with findings.",
      ].join("\n"),
    );

    const source = sourceOver(workspace);
    const primer = buildSkillsPrimer(await source.list(), {
      budgetChars: 1600,
      limit: 3,
    });

    expect(primer).toContain(`Local skills are stored in ${SKILLS_ROOT}`);
    expect(primer).toContain("activate_skill");
    expect(primer).toContain("- code-review: Review for regressions");
    expect(primer).toContain("when to use: Before merging");
    expect(primer).toContain(
      "- test-driven-development: Use before implementation",
    );
    expect(primer).not.toContain("Lead with findings.");
    expect(primer).not.toContain("Write the test first.");
  });

  it("supports YAML block scalar descriptions", async () => {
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

    const source = sourceOver(workspace);
    const descriptors = await source.list();

    expect(descriptors[0]?.description).toContain(
      "Create an execution plan\nbefore touching code.",
    );
  });

  it("loads a skill body by name with ${LIAORAN_SKILL_DIR} expanded", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile(
      "/.liaoran/skills/tdd/SKILL.md",
      `${TDD_SKILL}\nBase: \${LIAORAN_SKILL_DIR}/references`,
    );

    const source = sourceOver(workspace);
    const loaded = await source.load("test-driven-development");

    expect(loaded).not.toBeNull();
    expect(loaded?.body).toContain("Write the test first.");
    expect(loaded?.body).toContain("Base: /.liaoran/skills/tdd/references");
  });

  it("resolves aliases: $-prefix, directory name, and file path", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile("/.liaoran/skills/tdd/SKILL.md", TDD_SKILL);

    const source = sourceOver(workspace);
    await source.list();

    expect(await source.load("$test-driven-development")).not.toBeNull();
    expect(await source.load("tdd")).not.toBeNull();
    expect(await source.load("/.liaoran/skills/tdd/SKILL.md")).not.toBeNull();
    expect(await source.load("nope")).toBeNull();
  });

  it("enumerates bundled resources for directory skills and reads them safely", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile("/.liaoran/skills/tdd/SKILL.md", TDD_SKILL);
    await workspace.writeFile(
      "/.liaoran/skills/tdd/references/guide.md",
      "The guide.",
    );

    const source = sourceOver(workspace);
    const loaded = await source.load("test-driven-development");

    expect(loaded?.resources).toEqual([
      expect.objectContaining({
        path: "references/guide.md",
        kind: "reference",
      }),
    ]);

    const resource = await source.readResource?.(
      "test-driven-development",
      "references/guide.md",
    );
    expect(resource?.content).toBe("The guide.");

    expect(
      await source.readResource?.("test-driven-development", "../SKILL.md"),
    ).toBeNull();
    expect(
      await source.readResource?.("test-driven-development", "/etc/passwd"),
    ).toBeNull();
  });

  it("returns an empty catalog when the resolver gates skills off", async () => {
    const source = sourceOver(null);

    expect(await source.list()).toEqual([]);
    expect(source.fingerprint).toBe("empty");
    expect(buildSkillsPrimer(await source.list())).toBe("");
  });

  it("changes fingerprint when skills change and stays stable otherwise", async () => {
    const workspace = new FakeWorkspace();
    await workspace.writeFile("/.liaoran/skills/tdd/SKILL.md", TDD_SKILL);

    const source = sourceOver(workspace);
    await source.list();
    const first = source.fingerprint;
    await source.refresh?.();
    expect(source.fingerprint).toBe(first);

    await workspace.writeFile(
      "/.liaoran/skills/tdd/SKILL.md",
      `${TDD_SKILL}\nMore.`,
    );
    await source.refresh?.();
    expect(source.fingerprint).not.toBe(first);
  });
});
