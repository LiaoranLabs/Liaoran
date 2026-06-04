const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile filter summary defaults use field labels without Default or Any", () => {
  const headerSource = readFileSync(
    resolve(mobileRoot, "src/components/filterable-list-header.tsx"),
    "utf8",
  );
  const routeSource = readFileSync(resolve(mobileRoot, "app/filter.tsx"), "utf8");

  assert.match(headerSource, /sameStatuses\(filters\.statuses, DEFAULT_OPEN_STATUSES\)[\s\S]*return t\("mobile\.filters\.status"\)/);
  assert.match(headerSource, /statuses\.length === 0[\s\S]*return t\("mobile\.filters\.status"\)/);
  assert.match(headerSource, /summarizeNames\(labels, t\("mobile\.filters\.project"\)\)\.label/);
  assert.match(headerSource, /summarizeNames\(labels, t\("mobile\.filters\.priority"\)\)\.label/);
  assert.match(headerSource, /summarizeNames\(labels, t\("mobile\.filters\.energy"\)\)\.label/);
  assert.match(headerSource, /summarizeNames\(filters\.contexts, t\("mobile\.filters\.context"\)\)/);
  assert.match(headerSource, /summarizeNames\(filters\.labels, t\("mobile\.filters\.label"\)\)/);
  assert.match(routeSource, /projectIds\.length === 0\) return t\("mobile\.filters\.project"\)/);
});
