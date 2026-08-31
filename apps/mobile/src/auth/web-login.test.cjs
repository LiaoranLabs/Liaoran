const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadWebLogin() {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/web-login.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports, require },
    { filename: "web-login.ts" },
  );
  return mod.exports;
}

test("production mobile web login redirects to the apex login page", () => {
  const { getWebLoginRedirectUrl } = loadWebLogin();
  assert.equal(
    getWebLoginRedirectUrl("https://m.liaoran.com"),
    "https://liaoran.com/login",
  );
});

test("dev and unknown origins keep the RNW login screen", () => {
  const { getWebLoginRedirectUrl } = loadWebLogin();
  assert.equal(getWebLoginRedirectUrl("http://localhost:8081"), null);
  assert.equal(
    getWebLoginRedirectUrl("https://liaoran-mobile.pages.dev"),
    null,
  );
  assert.equal(getWebLoginRedirectUrl("https://liaoran.com"), null);
  assert.equal(getWebLoginRedirectUrl(null), null);
  assert.equal(getWebLoginRedirectUrl(undefined), null);
});
