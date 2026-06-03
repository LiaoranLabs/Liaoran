const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("RNW task row swipe actions reveal progressively with a clipped pane", () => {
  const source = readMobileSource("src/components/task-row.tsx");

  assert.doesNotMatch(source, /\bisWeb\b/);
  assert.match(source, /TASK_ROW_SWIPE_ACTION_REVEAL_MODE/);
  assert.match(source, /function renderSwipeActionReveal/);
  assert.match(source, /swipeActionRevealWidth/);
  assert.match(
    source,
    /Math\.min\(ACTION_PANE_WIDTH,\s*Math\.round\(Math\.abs\(translationX\)\)\)/,
  );
  assert.match(source, /"absolute inset-y-0 left-0 overflow-hidden"/);
  assert.match(source, /"absolute inset-y-0 right-0 overflow-hidden"/);
  assert.match(source, /style=\{\{ width: revealWidth \}\}/);
  assert.match(source, /function previewConfirmedSwipeActionReveal/);
  assert.match(source, /const revealTranslation =/);
  assert.match(source, /setRevealTranslation\(revealTranslation\)/);
  const actionPaneSource = source.slice(
    source.indexOf("function ActionPane"),
    source.indexOf("function CompleteAction"),
  );
  assert.doesNotMatch(actionPaneSource, /<Animated\.View/);
});

test("Expo task row keeps native swipe actions on the native driver path", () => {
  const source = readMobileSource("src/components/task-row.tsx");

  assert.match(source, /function getSwipeActionVisibility/);
  assert.match(source, /function createSwipeActionRevealGestureListener/);
  assert.match(source, /TASK_ROW_SWIPE_ACTION_REVEAL_MODE === "native"/);
  assert.match(source, /renderSwipeActionReveal\(\s*"right"/);
  assert.match(source, /renderSwipeActionReveal\(\s*"left"/);
});

test("RNW task row swipe yields vertical scroll to the browser (touch-action)", () => {
  // Without touchAction="pan-y", RNGH stamps touch-action:none on the
  // swipe layer, blocking touch-scroll of the list on every row (wheel
  // still works). Removed by a viewport revert once already — guard it.
  const source = readMobileSource("src/components/task-row.tsx");
  assert.match(source, /<PanGestureHandler[\s\S]*?touchAction="pan-y"[\s\S]*?onGestureEvent/);
});

test("RNW task row swipe activates horizontally instead of waiting for long press", () => {
  const source = readMobileSource("src/components/task-row.tsx");

  assert.match(
    source,
    /const TASK_ROW_WEB_SWIPE_ACTIVE_OFFSET_X: \[number, number\] = \[-16, 16\];/,
  );
  assert.match(
    source,
    /const TASK_ROW_SWIPE_PAN_GESTURE_PROPS =[\s\S]*Platform\.OS === "web"[\s\S]*activeOffsetX: TASK_ROW_WEB_SWIPE_ACTIVE_OFFSET_X[\s\S]*activateAfterLongPress: TASK_ROW_SWIPE_ARM_DELAY_MS/,
  );
  assert.match(
    source,
    /<PanGestureHandler[\s\S]*\{\.\.\.TASK_ROW_SWIPE_PAN_GESTURE_PROPS\}[\s\S]*failOffsetY=\{TASK_ROW_SWIPE_FAIL_OFFSET_Y\}/,
  );
  assert.doesNotMatch(
    source,
    /<PanGestureHandler[\s\S]*?activateAfterLongPress=\{TASK_ROW_SWIPE_ARM_DELAY_MS\}/,
  );
});

test("RNW task row swipe commits its mutation even if animation completion is skipped", () => {
  const source = readMobileSource("src/components/task-row.tsx");

  assert.match(source, /createTaskRowSwipeActionCommitter/);
  assert.match(source, /TASK_ROW_SWIPE_ACTION_FALLBACK_MS/);
  assert.match(source, /const completeSwipeAction = createTaskRowSwipeActionCommitter/);
  assert.match(source, /completeSwipeAction\.commit\(\)/);
});
