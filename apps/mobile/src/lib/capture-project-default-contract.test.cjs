const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function read(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

function readMaybe(path) {
  try {
    return read(path);
  } catch (err) {
    if (err && err.code === "ENOENT") return "";
    throw err;
  }
}

test("mobile project pages seed capture with the active project", () => {
  const routeHelper = readMaybe("src/lib/capture-route.ts");
  const tabs = read("app/(tabs)/_layout.tsx");
  const calendar = read("app/(tabs)/calendar.tsx");
  const capture = read("app/capture.tsx");

  assert.match(routeHelper, /projectId=\$\{encodeURIComponent\(project\)\}/);
  assert.match(routeHelper, /typeof project === "string" && project\.length > 0/);

  assert.match(tabs, /useGlobalProject/);
  assert.match(tabs, /fabRouteForTab\(activeTab, currentProject\)/);
  assert.match(tabs, /tab === "tasks" \|\| tab === "today"/);

  assert.match(calendar, /captureRoute\(\{\s*dueDate: endOfDay\(section\.date\),\s*project: pageProject,\s*\}\)/);

  assert.match(capture, /useLocalSearchParams<\{ dueDate\?: string; projectId\?: string \}>/);
  assert.match(capture, /const seedProjectId = parseProjectId\(params\.projectId\)/);
  assert.match(capture, /useState<string \| null>\(seedProjectId\)/);
  assert.match(capture, /lastParsedProjectKeyRef/);
});
