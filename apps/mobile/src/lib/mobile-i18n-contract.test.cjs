const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");
const repoRoot = resolve(mobileRoot, "../..");

function readMobile(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

function readRepo(path) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

test("mobile primary task surfaces pull user-visible copy from i18n", () => {
  const projectPager = readMobile("src/components/project-pager.tsx");
  const dateSheet = readMobile("src/components/date-sheet.tsx");
  const priorityPicker = readMobile("src/components/priority-picker-sheet.tsx");
  const metaRows = readMobile("src/components/task-meta-rows.tsx");
  const taskRow = readMobile("src/components/task-row.tsx");
  const capture = readMobile("app/capture.tsx");
  const tasks = readMobile("app/(tabs)/tasks.tsx");
  const today = readMobile("app/(tabs)/today.tsx");
  const filter = readMobile("app/filter.tsx");
  const filterHeader = readMobile("src/components/filterable-list-header.tsx");
  const projectPicker = readMobile("src/components/project-picker-sheet.tsx");
  const assigneePicker = readMobile("src/components/assignee-picker-sheet.tsx");
  const sectionPicker = readMobile("src/components/section-picker-sheet.tsx");
  const labelPicker = readMobile("src/components/label-picker-sheet.tsx");
  const fab = readMobile("src/components/fab.tsx");
  const undoToast = readMobile("src/components/undo-toast.tsx");
  const schema = readRepo("packages/shared/src/locales/schema.ts");

  for (const source of [
    projectPager,
    dateSheet,
    priorityPicker,
    metaRows,
    taskRow,
    capture,
    tasks,
    today,
    filter,
    filterHeader,
    projectPicker,
    assigneePicker,
    sectionPicker,
    labelPicker,
    fab,
    undoToast,
  ]) {
    assert.match(source, /useI18n/);
  }

  for (const [name, source, patterns] of [
    ["project pager", projectPager, [/return "All Tasks"/, /return "No Project"/]],
    ["date sheet", dateSheet, [/"Today"/, /"Tomorrow"/, /"This weekend"/, /"Next week"/, /"No date"/, />Date</, />Done</, />Time</, />Repeat</]],
    ["priority picker", priorityPicker, [/"Urgent"/, /"High"/, /"Medium"/, /"Low"/, /"No priority"/, />Priority</]],
    ["task meta rows", metaRows, [/"Inbox"/, /"Priority"/, /"Energy"/, /"Add label"/, /"Add context"/, />More</, /label="Section"/, /value=\{sectionTitle \?\? "No section"\}/, /label="Assignee"/, />Energy</, /"No preference"/]],
    ["task row", taskRow, [/"Urgent"/, /"High"/, /"Medium"/, /"Low"/, />Running</]],
    ["capture", capture, [/"Couldn't finish saving"/, /"Discard\?"/, /"Your draft will be lost\."/,
      /"Keep editing"/, /"Discard"/, />Cancel</, />New task</, />Save</,
      /placeholder="What needs doing\?/, />Attachments</, />Notes</, /placeholder="Anything else\?"/]],
    ["tasks tab", tasks, [/"No matches"/, /"No tasks"/, /"Task deleted"/, /title="Tasks"/, /"No project"/]],
    ["today tab", today, [/"No matches today"/, /"Nothing on Today"/, /"Task deleted"/, /title="Today"/, /title: "Today"/, /`Overdue ·/]],
    ["filter", filter, [/"All projects"/, /"No project"/, /"Project"/, /accessibilityLabel="Back to filters"/, /accessibilityLabel="Close"/, />Filter</, />Status</, />Priority</, />Search</, /placeholder="Title or description"/, />Reset to default</]],
    ["filter header", filterHeader, [/accessibilityLabel="Filter"/, /accessibilityLabel="Edit filters"/, />Filter</]],
    ["project picker", projectPicker, [/>Project</, /"Inbox \(no project\)"/]],
    ["assignee picker", assigneePicker, [/>Assignee</, /"No assignee"/, /No agents yet/]],
    ["section picker", sectionPicker, [/>Section</, /"No section"/, /This project has no sections/, /Pick a project first/]],
    ["label picker", labelPicker, [/"Contexts"/, /"Labels"/, />Done</, /"Change or add contexts…"/, /"Change or add labels…"/, /"No contexts found"/, /"No labels found"/, /`Delete \$\{noun\} permanently\?`/, /"Cancel"/, /"Delete"/, /Create "\{item.name\}"/]],
    ["fab", fab, [/accessibilityLabel="Capture"/]],
    ["undo toast", undoToast, [/>Undo</]],
  ]) {
    for (const pattern of patterns) {
      assert.doesNotMatch(source, pattern, `${name} still has ${pattern}`);
    }
  }

  for (const key of [
    "mobile.project.allTasks",
    "mobile.filters.noTasks",
    "mobile.capture.placeholder",
    "mobile.date.thisWeekend",
    "mobile.label.deleteLabelTitle",
  ]) {
    assert.match(schema, new RegExp(`"${key}"`));
  }
});
