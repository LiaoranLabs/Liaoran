const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile label picker searches, creates, and keeps selected rows first", () => {
  const source = readFileSync(
    resolve(mobileRoot, "src/components/label-picker-sheet.tsx"),
    "utf8",
  );
  const metaRows = readFileSync(
    resolve(mobileRoot, "src/components/task-meta-rows.tsx"),
    "utf8",
  );

  assert.match(source, /Change or add labels/);
  assert.match(source, /Change or add contexts/);
  assert.match(source, /selectedLabels/);
  assert.match(source, /unselectedLabels/);
  assert.match(source, /selected-unselected/);
  assert.match(source, /handleQuerySubmit/);
  assert.match(source, /type: "create"/);
  assert.match(source, /LABEL_COLOR_OPTIONS/);
  assert.match(source, /createColor/);
  assert.match(source, /Delete \$\{noun\} permanently/);
  assert.match(source, /labelsCollection\.delete\(name\)/);
  assert.doesNotMatch(source, /newPlaceholder/);
  assert.doesNotMatch(metaRows, /onLabelNamesChange\(labelNames\.filter/);
  assert.doesNotMatch(metaRows, /onContextsChange\(contexts\.filter/);
});
