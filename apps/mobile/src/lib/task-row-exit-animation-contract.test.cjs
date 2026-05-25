const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobile(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("task row removals animate inside the row before collection changes", () => {
  const taskRow = readMobile("src/components/task-row.tsx");
  const tabs = [
    readMobile("app/(tabs)/tasks.tsx"),
    readMobile("app/(tabs)/today.tsx"),
    readMobile("app/(tabs)/calendar.tsx"),
  ];

  assert.match(taskRow, /type LayoutChangeEvent/);
  assert.match(taskRow, /Easing/);
  assert.match(taskRow, /const TASK_ROW_EXIT_CONTENT_MS = 140/);
  assert.match(taskRow, /const TASK_ROW_EXIT_COLLAPSE_MS = 260/);
  assert.match(taskRow, /animateCompleteExit\?: boolean/);
  assert.match(taskRow, /animateUncompleteExit\?: boolean/);
  assert.match(taskRow, /animateArchiveExit\?: boolean/);
  assert.match(taskRow, /animateDeleteExit\?: boolean/);
  assert.match(taskRow, /const rowExitContentProgress = useRef\(new Animated\.Value\(1\)\)\.current/);
  assert.match(taskRow, /const rowExitProgress = useRef\(new Animated\.Value\(1\)\)\.current/);
  assert.match(taskRow, /const rowExitInFlightRef = useRef\(false\)/);
  assert.match(taskRow, /const \[rowMeasuredHeight, setRowMeasuredHeight\] = useState\(0\)/);
  assert.match(taskRow, /const \[rowExiting, setRowExiting\] = useState\(false\)/);
  assert.match(taskRow, /const rowExitContentTranslateY = rowExitContentProgress\.interpolate/);
  assert.match(taskRow, /outputRange: \[-6, 0\]/);
  assert.match(taskRow, /function handleRowLayout\(e: LayoutChangeEvent\)/);
  assert.match(taskRow, /if \(rowExitInFlightRef\.current\) return/);
  assert.match(taskRow, /function getSwipeActionShouldExit/);
  assert.match(
    taskRow,
    /\(rawStatus === "done" \? animateUncompleteExit : animateCompleteExit\) ===\s*true/,
  );
  assert.match(
    taskRow,
    /\(rawStatus === "archived" \? animateDeleteExit : animateArchiveExit\) ===\s*true/,
  );
  assert.match(taskRow, /function runTaskRowExitAnimation\(onComplete: \(\) => void\)/);
  assert.match(taskRow, /rowExitContentProgress\.setValue\(1\)/);
  assert.match(taskRow, /rowExitProgress\.setValue\(1\)/);
  assert.match(taskRow, /Animated\.parallel\(\[/);
  assert.match(taskRow, /Animated\.timing\(rowExitContentProgress/);
  assert.match(taskRow, /duration: TASK_ROW_EXIT_CONTENT_MS/);
  assert.match(taskRow, /useNativeDriver: true/);
  assert.match(taskRow, /Animated\.timing\(rowExitProgress/);
  assert.match(taskRow, /toValue: 0/);
  assert.match(taskRow, /duration: TASK_ROW_EXIT_COLLAPSE_MS/);
  assert.match(taskRow, /easing: Easing\.out\(Easing\.cubic\)/);
  assert.match(taskRow, /useNativeDriver: false/);
  assert.match(taskRow, /setRowExiting\(true\)/);
  assert.match(taskRow, /setRowExiting\(false\)/);
  assert.match(taskRow, /if \(shouldExit\) \{\s*runTaskRowExitAnimation\(\(\) => \{\s*swipeActionInFlightRef\.current = false;\s*setConfirmingSwipeSide\(null\);\s*handler\(\);\s*\}\);\s*return;\s*\}/);
  assert.match(taskRow, /onLayout=\{handleRowLayout\}/);
  assert.match(taskRow, /opacity: rowExitContentProgress/);
  assert.match(taskRow, /\{ translateY: rowExitContentTranslateY \}/);
  assert.match(taskRow, /height: rowExiting \? rowExitHeight : undefined/);
  assert.match(taskRow, /overflow: rowExiting \? "hidden" : undefined/);

  for (const source of tabs) {
    assert.doesNotMatch(source, /task-row-exit-actions/);
    assert.match(source, /animateCompleteExit=\{\s*!matchesStatus\(\{ \.\.\.item, status: "done" \}, filters\.statuses\)\s*\}/);
    assert.match(source, /animateUncompleteExit=\{\s*!matchesStatus\(\{ \.\.\.item, status: "inbox" \}, filters\.statuses\)\s*\}/);
    assert.match(source, /animateArchiveExit=\{\s*!matchesStatus\(\{ \.\.\.item, status: "archived" \}, filters\.statuses\)\s*\}/);
    assert.match(source, /animateDeleteExit/);
    assert.match(source, /tasksCollection\.update\(item\.id/);
    assert.match(source, /queue\(item\.id, \(\) => tasksCollection\.delete\(item\.id\)\)/);
  }
});
