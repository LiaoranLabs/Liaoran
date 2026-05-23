const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("gesture handler root does not carry nativewind theme variables", () => {
  const source = readFileSync(resolve(mobileRoot, "app/_layout.tsx"), "utf8");

  assert.match(source, /<GestureHandlerRootView style=\{\{ flex: 1 \}\}>/);
  assert.match(
    source,
    /<View style=\{\[\{ flex: 1, backgroundColor: bg \}, themeStyle\]\}>/,
  );
  assert.doesNotMatch(source, /<GestureHandlerRootView[^>]*themeStyle/);
});
