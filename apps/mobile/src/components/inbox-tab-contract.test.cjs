const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("mobile tab bar registers a first-class inbox tab", () => {
  const source = readMobileSource("app/(tabs)/_layout.tsx");

  assert.match(source, /name="inbox"/);
  assert.match(source, /t\("sidebar\.inbox"\)/);
  assert.match(source, /tab === "inbox"/);
});

test("mobile inbox tab renders only inbox-status tasks", () => {
  const source = readMobileSource("app/(tabs)/inbox.tsx");

  assert.match(source, /const FILTER_KEY = "inbox"/);
  assert.match(source, /task\.status === "inbox"/);
  assert.match(source, /title=\{t\("sidebar\.inbox"\)\}/);
  assert.match(source, /icon=\{Inbox\}/);
  assert.match(source, /showStatusFilter=\{false\}/);
});
