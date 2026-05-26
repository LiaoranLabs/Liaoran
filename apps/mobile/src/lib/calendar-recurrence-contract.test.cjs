const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobile(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("mobile calendar projects recurring due dates across the visible window", () => {
  const calendar = readMobile("app/(tabs)/calendar.tsx");

  assert.match(calendar, /expandRecurrenceInRange/);
  assert.match(calendar, /const recurrenceRangeEnd = new Date\(windowEnd - 1\)/);
  assert.match(
    calendar,
    /const occurrences = t\.recurrence[\s\S]*\? expandRecurrenceInRange\(t\.recurrence, dueDate, recurrenceRangeEnd\)[\s\S]*: \[dueDate\]/,
  );
  assert.match(calendar, /for \(const occurrence of occurrences\)/);
  assert.match(calendar, /const isMaster = occurrence\.getTime\(\) === dueDate\.getTime\(\)/);
  assert.match(
    calendar,
    /const instance: Task = isMaster[\s\S]*\? \{ \.\.\.t, dueDate \}[\s\S]*: \{ \.\.\.t, dueDate: occurrence \}/,
  );
  assert.match(calendar, /if \(isMaster\) overdue\.push\(instance\)/);
  assert.match(calendar, /function calendarTaskKey\(item: Task\): string/);
  assert.match(calendar, /keyExtractor=\{calendarTaskKey\}/);
});
