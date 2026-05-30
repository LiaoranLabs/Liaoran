import { describe, expect, it } from "vitest";
import { getUploadRelativePath } from "./workspace-upload";
import {
  parseSkillMarkdownSummary,
  prepareSkillDirectoryUploadFiles,
  prepareSkillFileUpload,
} from "./workspace-skills";

describe("workspace skills helpers", () => {
  it("parses skill frontmatter for display metadata", () => {
    expect(
      parseSkillMarkdownSummary(
        [
          "---",
          "name: code-review",
          'description: "Review code changes"',
          "---",
          "",
          "# Ignore this heading",
        ].join("\n"),
        "fallback",
      ),
    ).toEqual({
      name: "code-review",
      description: "Review code changes",
    });
  });

  it("parses YAML block scalar descriptions instead of showing the marker", () => {
    expect(
      parseSkillMarkdownSummary(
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
        "fallback",
      ),
    ).toEqual({
      name: "autoplan",
      description: "Create an execution plan\nbefore touching code.",
    });
  });

  it("prepares a single SKILL.md upload under a directory named from frontmatter", async () => {
    const file = new File(
      [
        [
          "---",
          "name: My Skill!",
          "description: Test skill",
          "---",
          "",
          "Instructions",
        ].join("\n"),
      ],
      "SKILL.md",
      { type: "text/markdown" },
    );

    const prepared = await prepareSkillFileUpload(file);

    expect(getUploadRelativePath(prepared)).toBe("my-skill/SKILL.md");
  });

  it("keeps directory upload relative paths intact", () => {
    const file = new File(["content"], "SKILL.md");
    Object.defineProperty(file, "webkitRelativePath", {
      value: "review/SKILL.md",
    });

    const prepared = prepareSkillDirectoryUploadFiles([file]);

    expect(getUploadRelativePath(prepared[0])).toBe("review/SKILL.md");
  });

  it("strips a selected parent skills directory when it contains multiple skill folders", () => {
    const review = fileWithRelativePath("SKILL.md", "skills/review/SKILL.md");
    const reviewAsset = fileWithRelativePath(
      "notes.md",
      "skills/review/notes.md",
    );
    const polish = fileWithRelativePath("SKILL.md", "skills/polish/SKILL.md");

    const prepared = prepareSkillDirectoryUploadFiles([
      review,
      reviewAsset,
      polish,
    ]);

    expect(prepared.map(getUploadRelativePath)).toEqual([
      "review/SKILL.md",
      "review/notes.md",
      "polish/SKILL.md",
    ]);
  });
});

function fileWithRelativePath(name: string, relativePath: string): File {
  const file = new File(["content"], name);
  Object.defineProperty(file, "webkitRelativePath", {
    value: relativePath,
  });
  return file;
}
