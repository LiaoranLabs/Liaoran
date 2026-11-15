const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mod = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(resolve(__dirname, "task-reminder-navigation.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: mod, exports: mod.exports, encodeURIComponent });
const { taskReminderNavigation } = mod.exports;
const personal = { id: "user-1", kind: "personal", role: "owner", name: "" };
const organization = { id: "org_1", kind: "organization", role: "editor", name: "Team" };
const resolveTarget = (data, spaces = [personal, organization]) => taskReminderNavigation(data, spaces, personal.id);

test("organization reminders resolve a membership-validated organization before opening the task", () => {
  const target = resolveTarget({ type: "task_reminder", spaceId: "org_1", taskId: "task-1" });
  assert.equal(target.space, organization);
  assert.equal(target.url, "/tasks/task-1");
  assert.equal(target.unavailable, false);
});

test("personal reminders select the personal space even when opened from an organization", () => {
  const target = resolveTarget({ type: "task_reminder", taskId: "task-1" });
  assert.equal(target.space, personal);
  assert.equal(target.url, "/tasks/task-1");
});

test("revoked organization reminders return to the personal inbox without opening a task", () => {
  const target = resolveTarget({ type: "task_reminder", spaceId: "org_revoked", taskId: "private-task" });
  assert.equal(target.space, personal);
  assert.equal(target.url, "/(tabs)/inbox");
  assert.equal(target.unavailable, true);
});

test("unrelated notifications are ignored and task identifiers remain one path segment", () => {
  assert.equal(resolveTarget({ type: "other", taskId: "task-1" }), null);
  assert.equal(resolveTarget({ type: "task_reminder", taskId: "../settings" }).url, "/tasks/..%2Fsettings");
  assert.equal(resolveTarget({ type: "task_reminder" }).url, "/(tabs)/inbox");
});
