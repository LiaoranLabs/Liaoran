const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadAppVersion(constants = {}) {
  const source = readFileSync(resolve(__dirname, "app-version.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "expo-constants") {
        return { __esModule: true, default: constants };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "app-version.ts" });
  return mod.exports;
}

test("formats the app version for display", () => {
  const { formatAppVersion } = loadAppVersion();

  assert.equal(formatAppVersion("0.1.0"), "v0.1.0");
  assert.equal(formatAppVersion(""), "v0.0.0");
  assert.equal(formatAppVersion(null), "v0.0.0");
});

test("uses the installed native app version before expo config", () => {
  const { APP_VERSION } = loadAppVersion({
    nativeAppVersion: "1.2.3",
    expoConfig: { version: "0.1.0" },
  });

  assert.equal(APP_VERSION, "v1.2.3");
});

test("falls back to expo config version", () => {
  const { APP_VERSION } = loadAppVersion({
    expoConfig: { version: "0.1.0" },
  });

  assert.equal(APP_VERSION, "v0.1.0");
});
