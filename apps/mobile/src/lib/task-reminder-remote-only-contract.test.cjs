const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("mobile task reminders do not schedule local notifications", () => {
  const source = readMobileSource("src/lib/task-reminder-notifications.ts");

  assert.doesNotMatch(source, /scheduleNotificationAsync/);
  assert.match(source, /export async function clearScheduledTaskReminders/);
  assert.match(source, /cancelScheduledNotificationAsync/);
});

test("mobile notification observer handles server task reminder push data", () => {
  const source = readMobileSource("src/lib/task-reminder-notifications.ts");

  assert.match(source, /data\.type === "task_reminder"/);
  assert.match(
    source,
    /typeof data\.url === "string" \? data\.url : `\/tasks\/\$\{data\.taskId\}`/,
  );
});

test("mobile task reminder channel avoids a hard-coded brand locale", () => {
  const source = readMobileSource("src/lib/task-reminder-notifications.ts");

  assert.doesNotMatch(source, /Due date reminders for Liaoran tasks/);
});

test("root layout cleans old local reminders instead of reconciling new ones", () => {
  const source = readMobileSource("app/_layout.tsx");

  assert.doesNotMatch(source, /useTaskReminderReconciler/);
  assert.match(source, /useTaskReminderCleanup/);
});
