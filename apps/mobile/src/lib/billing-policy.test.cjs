const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const test = require("node:test");
const ts = require("typescript");

const { outputText } = ts.transpileModule(
  readFileSync(require.resolve("./billing-policy.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
);
const policy = { exports: {} };
new Function("exports", outputText)(policy.exports);
const { supportsStripeBilling } = policy.exports;

test("iOS personal and team accounts cannot open Stripe checkout", () => {
  assert.equal(supportsStripeBilling("ios", false), false);
  assert.equal(supportsStripeBilling("ios", true), false);
});

test("web accounts and Android teams retain Stripe billing", () => {
  assert.equal(supportsStripeBilling("web", false), true);
  assert.equal(supportsStripeBilling("web", true), true);
  assert.equal(supportsStripeBilling("android", true), true);
  assert.equal(supportsStripeBilling("android", false), false);
});
