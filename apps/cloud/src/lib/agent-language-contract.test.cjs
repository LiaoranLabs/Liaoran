const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const repoRoot = resolve(__dirname, "../../../..");

function readRepo(path) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

function loadAgentLanguageModule() {
  const source = readRepo("apps/cloud/src/lib/agent-language.ts");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  new Function("exports", "module", outputText)(mod.exports, mod);
  return mod.exports;
}

test("agent language contract resolves locale headers and inferred user language", () => {
  const {
    buildAgentSystemPrompt,
    resolveResponseLanguage,
    responseLanguageFromHeaders,
  } = loadAgentLanguageModule();

  assert.equal(
    responseLanguageFromHeaders(
      new Headers({ "x-liaoran-locale": "zh-CN" }),
    ),
    "Simplified Chinese (zh-CN)",
  );
  assert.equal(
    resolveResponseLanguage({
      messages: [{ role: "user", content: "请帮我整理一个项目计划" }],
    }),
    "Simplified Chinese (zh-CN)",
  );

  const system = buildAgentSystemPrompt({
    baseSystem: "You are Liaoran.",
    workspacePrimer: "\nWorkspace:\nUse absolute paths.",
    responseLanguage: "Simplified Chinese (zh-CN)",
  });
  assert.match(
    system,
    /User-facing response language: Simplified Chinese \(zh-CN\)/,
  );
  assert.match(system, /All user-visible prose, plans, summaries/);
  assert.match(system, /Preserve code, identifiers, commands, logs/);
  assert.match(system, /Workspace:\nUse absolute paths\./);
});
