const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobile(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("someday review dates do not expose recurrence controls", () => {
  const detail = readMobile("app/tasks/[id].tsx");
  const metaRows = readMobile("src/components/task-meta-rows.tsx");
  const statusPicker = readMobile("src/components/status-picker-sheet.tsx");
  const taskRow = readMobile("src/components/task-row.tsx");

  assert.match(detail, /const supportsDueRecurrence = task\.status !== "someday"/);
  assert.match(detail, /supportsRecurrence=\{supportsDueRecurrence\}/);
  assert.match(
    detail,
    /recurrence=\{[\s\S]*supportsDueRecurrence \? \(task\.recurrence\?\.rule \?\? null\) : null[\s\S]*\}/,
  );
  assert.match(detail, /patch\(\{ reviewAt: next, recurrence: null \}\)/);

  assert.match(metaRows, /supportsRecurrence\?: boolean/);
  assert.match(metaRows, /supportsRecurrence = true/);
  assert.match(metaRows, /const recurrenceChip = supportsRecurrence && recurrence \?/);
  assert.match(
    metaRows,
    /onCommitRecurrence=\{[\s\S]*supportsRecurrence \? onRecurrenceChange : undefined[\s\S]*\}/,
  );

  assert.match(
    statusPicker,
    /case "someday":[\s\S]*dueDate: null,[\s\S]*recurrence: null,/,
  );
  assert.match(
    taskRow,
    /const recurrence = status === "someday" \? null : task\.recurrence/,
  );
});
