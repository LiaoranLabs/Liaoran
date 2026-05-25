const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function read(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("mobile task surfaces use readable text and touch scale", () => {
  const taskRow = read("src/components/task-row.tsx");
  const metaRows = read("src/components/task-meta-rows.tsx");
  const attachments = read("src/components/attachment-pickers.tsx");
  const tabs = read("app/(tabs)/_layout.tsx");
  const capture = read("app/capture.tsx");
  const calendar = read("app/(tabs)/calendar.tsx");
  const today = read("app/(tabs)/today.tsx");
  const detail = read("app/tasks/[id].tsx");
  const filterHeader = read("src/components/filterable-list-header.tsx");
  const theme = read("../../packages/shared/src/theme.ts");

  assert.match(taskRow, /border-l-4 px-4 py-4/);
  assert.match(taskRow, /TASK_ROW_DIMMED_OPACITY/);
  assert.match(taskRow, /text-lg leading-6/);
  assert.match(taskRow, /text-sm font-medium/);
  assert.match(taskRow, /gap-2 mt-2/);
  assert.doesNotMatch(taskRow, /Overdue ·/);
  assert.doesNotMatch(taskRow, /function dueDateChipClassName/);

  assert.match(metaRows, /min-h-9 flex-row items-center gap-1\.5 rounded-full border px-3 py-1\.5/);
  assert.match(metaRows, /hitSlop=\{6\}/);
  assert.match(metaRows, /className=\{cn\("text-sm"/);
  assert.match(metaRows, /flex-row flex-wrap gap-2/);

  assert.match(attachments, /min-h-9 flex-row items-center gap-1\.5 rounded-full/);
  assert.match(attachments, /hitSlop=\{6\}/);
  assert.match(attachments, /text-foreground text-sm/);

  assert.match(filterHeader, /text-muted-foreground text-sm font-medium uppercase/);
  assert.match(filterHeader, /min-h-10 flex-row items-center gap-2/);
  assert.match(filterHeader, /text-primary text-base font-medium/);

  assert.match(capture, /text-foreground text-xl leading-7/);
  assert.match(detail, /text-foreground text-2xl leading-8 font-semibold/);
  assert.match(today, /SectionList/);
  assert.match(today, /OVERDUE_ISO/);
  assert.match(today, /section\.iso === OVERDUE_ISO/);
  assert.match(today, /mobile\.filters\.overdueCount/);
  assert.match(calendar, /AlertTriangle/);
  assert.match(calendar, /section\.iso === OVERDUE_ISO/);
  assert.match(calendar, /min-h-12/);
  assert.match(calendar, /text-base font-semibold/);
  for (const overdueSurface of [today, calendar]) {
    assert.match(overdueSurface, /border-due-overdue-border bg-due-overdue/);
    assert.match(overdueSurface, /text-due-overdue-foreground/);
    assert.doesNotMatch(overdueSurface, /border-danger-border bg-danger/);
    assert.doesNotMatch(overdueSurface, /text-danger-foreground/);
    assert.doesNotMatch(overdueSurface, /bg-danger-solid/);
  }
  assert.match(theme, /--due-overdue-border/);
  assert.doesNotMatch(theme, /overdue: \w+Status\.danger/);
  for (const [, , bg, border] of theme.matchAll(
    /const \w+DueOverdue = tone\("([^"]+)", "([^"]+)", "([^"]+)"\)/g,
  )) {
    assert.doesNotMatch(bg, /rgba|transparent/);
    assert.doesNotMatch(border, /rgba|transparent/);
  }
  assert.match(calendar, /<UiIcon\s+as=\{Plus\}\s+className="text-foreground"\s+size=\{16\}/);
  assert.doesNotMatch(calendar, /<Plus\s+size=\{16\}\s*\/>/);

  assert.match(tabs, /tabBarLabelStyle/);
  assert.match(tabs, /fontSize: 12/);
  assert.match(tabs, /minHeight: 64/);
  assert.match(tabs, /Math\.max\(size, 23\)/);
});
