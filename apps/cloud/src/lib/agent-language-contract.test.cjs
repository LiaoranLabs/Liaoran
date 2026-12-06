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
  const requireShim = (specifier) => {
    if (specifier === "@liaoran/shared/locales") {
      // Pins the wire header name the whole locale contract rides on.
      return { LOCALE_HEADER: "x-liaoran-locale" };
    }
    throw new Error(`Unexpected import: ${specifier}`);
  };
  new Function("exports", "module", "require", outputText)(
    mod.exports,
    mod,
    requireShim,
  );
  return mod.exports;
}

test("agent language contract resolves locale headers and inferred user language", () => {
  const {
    buildAgentSystemPrompt,
    resolveResponseLanguage,
    shouldUseStoredLanguagePreference,
  } = loadAgentLanguageModule();

  assert.equal(
    shouldUseStoredLanguagePreference({
      preferenceUpdatedAt: "2026-08-25T10:01:00.000Z",
      responseLanguage: "en",
      responseLanguageObservedAt: Date.parse("2026-08-25T10:00:00.000Z"),
    }),
    true,
  );
  assert.equal(
    shouldUseStoredLanguagePreference({
      preferenceUpdatedAt: "2026-08-25T10:00:00.000Z",
      responseLanguage: "en",
      responseLanguageObservedAt: Date.parse("2026-08-25T10:01:00.000Z"),
    }),
    false,
  );
  // Scheduled runs carry no request snapshot, so the stored account
  // preference wins outright.
  assert.equal(
    shouldUseStoredLanguagePreference({
      preferenceUpdatedAt: "2026-08-25T10:00:00.000Z",
      responseLanguage: undefined,
      responseLanguageObservedAt: Date.parse("2026-08-25T10:01:00.000Z"),
    }),
    true,
  );
  assert.equal(
    resolveResponseLanguage({
      messages: [{ role: "user", content: "请帮我整理一个项目计划" }],
    }),
    "Simplified Chinese (zh-CN)",
  );
  assert.equal(
    resolveResponseLanguage({
      messages: [
        { role: "user", content: "请帮我整理一个项目计划" },
        { role: "user", metadata: { notice: true }, content: "Sandbox job finished." },
      ],
    }),
    "Simplified Chinese (zh-CN)",
  );
  assert.equal(
    resolveResponseLanguage({
      preferredLocale: "zh-CN",
      responseLanguage: "English",
      messages: [{ role: "user", content: "Review the inbox" }],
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
