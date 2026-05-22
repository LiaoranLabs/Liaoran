const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("filter chips use stable sizing and semantic active colors", () => {
  const chipSource = readFileSync(
    resolve(mobileRoot, "src/components/chip.tsx"),
    "utf8",
  );
  const filterSource = readFileSync(
    resolve(mobileRoot, "app/filter.tsx"),
    "utf8",
  );

  assert.match(chipSource, /activeClasses\?: TokenClassNames/);
  assert.match(chipSource, /min-h-9 flex-row items-center gap-1\.5 rounded-full border px-3/);
  assert.match(chipSource, /"font-medium"/);
  assert.match(chipSource, /"border-border bg-transparent active:bg-muted\/20"/);
  assert.doesNotMatch(chipSource, /active\s*\?\s*`\$\{text\} font-medium/);

  assert.match(filterSource, /TASK_STATUS_CLASSES\[s\.value\]/);
  assert.match(filterSource, /PRIORITY_CLASSES\[p\.value\]/);
});
