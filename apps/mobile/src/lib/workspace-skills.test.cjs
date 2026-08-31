const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");
const repoRoot = resolve(mobileRoot, "../..");

function transpile(file) {
  const source = readFileSync(file, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadSharedWorkspaceSkills() {
  const mod = { exports: {} };
  vm.runInNewContext(
    transpile(
      resolve(repoRoot, "packages/shared/src/files/workspace-skills.ts"),
    ),
    { module: mod, exports: mod.exports },
    { filename: "workspace-skills.ts" },
  );
  return mod.exports;
}

function loadMobileWorkspaceSkills() {
  const shared = loadSharedWorkspaceSkills();
  const mod = { exports: {} };
  const requireStub = (specifier) => {
    if (specifier === "@liaoran/shared/files/workspace-skills") return shared;
    return require(specifier);
  };

  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/lib/workspace-skills.ts")),
    { require: requireStub, module: mod, exports: mod.exports },
    { filename: "workspace-skills.ts" },
  );
  return mod.exports;
}

test("mobile skill upload path uses the skill frontmatter name", () => {
  const { skillUploadRelativePathFromMarkdown } = loadMobileWorkspaceSkills();

  const relativePath = skillUploadRelativePathFromMarkdown(
    [
      "---",
      "name: My Skill!",
      "description: |",
      "  Do the thing",
      "  safely.",
      "---",
      "",
      "# My Skill",
    ].join("\n"),
    "SKILL.md",
  );

  assert.equal(relativePath, "my-skill/SKILL.md");
});
