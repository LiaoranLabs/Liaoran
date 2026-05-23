const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function read(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("mobile groups raw task statuses for filters without replacing row status labels", () => {
  const groups = read("src/lib/mobile-status-groups.ts");
  const filter = read("app/filter.tsx");
  const picker = read("src/components/status-picker-sheet.tsx");
  const row = read("src/components/task-row.tsx");
  const filters = read("src/lib/task-filters.ts");
  const pickerOptions = picker.match(/const STATUS_OPTIONS: StatusOption\[] = \[([\s\S]*?)\];/)?.[1] ?? "";

  assert.match(groups, /id: "open"[\s\S]*statuses: \["inbox", "next", "in_progress", "someday"\]/);
  assert.match(groups, /id: "blocked"[\s\S]*statuses: \["waiting", "blocked"\]/);
  assert.match(groups, /id: "reference"[\s\S]*statuses: \["reference"\]/);
  assert.match(groups, /id: "done"[\s\S]*statuses: \["done"\]/);
  assert.match(groups, /id: "archived"[\s\S]*statuses: \["archived"\]/);
  assert.match(groups, /defaultStatus: "next"/);
  assert.match(groups, /toggleMobileStatusGroup/);
  assert.match(groups, /summarizeMobileStatusSelection/);

  assert.match(filter, /MOBILE_STATUS_GROUPS\.map/);
  assert.match(filter, /toggleMobileStatusGroup\(d\.statuses, group\)/);
  assert.doesNotMatch(filter, /INDIVIDUAL_STATUSES/);

  assert.match(picker, /const STATUS_OPTIONS: StatusOption\[] = \[/);
  assert.match(picker, /status: "next"[\s\S]*labelKey: "task\.status\.next"/);
  assert.match(picker, /status: "waiting"[\s\S]*labelKey: "task\.status\.waiting"/);
  assert.doesNotMatch(pickerOptions, /status: "in_progress"/);
  assert.doesNotMatch(pickerOptions, /status: "blocked"/);
  assert.match(picker, /const VARIANT_LABEL_KEYS: Record<TaskPillVariant, TranslationKey>/);
  assert.match(picker, /next: "task\.detail\.state\.next"/);
  assert.match(picker, /TASK_STATUS_CLASSES\[item\.status\]/);
  assert.match(picker, /value === item\.status/);
  assert.match(picker, /onSelect\(item\.status\)/);
  assert.doesNotMatch(picker, /mobileStatusGroupForStatus/);
  assert.doesNotMatch(picker, /MOBILE_STATUS_GROUPS/);
  assert.doesNotMatch(picker, /label: "Open"/);

  assert.match(row, /const STATUS_LABEL_KEYS: Record<TaskStatus, TranslationKey>/);
  assert.match(row, /in_progress: "task\.status\.in_progress"/);
  assert.match(row, /statusClasses = TASK_STATUS_CLASSES\[status\]/);
  assert.match(row, /\{t\(STATUS_LABEL_KEYS\[status\]\)\}/);
  assert.doesNotMatch(row, /mobileStatusGroupForStatus\(status\)/);

  assert.match(filters, /Open, Blocked, Reference/);
  assert.match(filters, /summarizeMobileStatusSelection/);
});
