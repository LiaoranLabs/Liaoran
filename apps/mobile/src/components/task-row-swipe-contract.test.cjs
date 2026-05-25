const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("task row swipe actions use progressive fixed-width motion", () => {
  const source = readFileSync(
    resolve(mobileRoot, "src/components/task-row.tsx"),
    "utf8",
  );

  assert.match(source, /const ACTION_PANE_WIDTH = 96/);
  assert.match(source, /const SWIPE_ACTION_THRESHOLD = 56/);
  assert.match(source, /const SWIPE_FADE_OUT_MS = 150/);
  assert.match(source, /const SWIPE_FADE_IN_MS = 120/);
  assert.match(source, /const TASK_ROW_SWIPE_ARM_DELAY_MS = 450/);
  assert.match(source, /const TASK_ROW_DIMMED_OPACITY = 0\.34/);
  assert.match(source, /PanGestureHandler/);
  assert.match(source, /activateAfterLongPress=\{TASK_ROW_SWIPE_ARM_DELAY_MS\}/);
  assert.match(source, /activeOffsetX=\{\[-8, 8\]\}/);
  assert.match(source, /failOffsetY=\{\[-16, 16\]\}/);
  assert.match(source, /function ActionPane/);
  assert.match(source, /pointerEvents="none"/);
  assert.match(source, /style=\{\{ width: ACTION_PANE_WIDTH \}\}/);
  assert.match(source, /translationX: swipeTranslateX/);
  assert.match(source, /const clampedSwipeTranslateX = swipeTranslateX\.interpolate/);
  assert.match(source, /transform: \[\{ translateX: clampedSwipeTranslateX \}\]/);
  assert.match(source, /state === State\.ACTIVE/);
  assert.match(source, /translationX >= SWIPE_ACTION_THRESHOLD/);
  assert.match(source, /translationX <= -SWIPE_ACTION_THRESHOLD/);
  assert.match(source, /Animated\.timing\(rowOpacity/);
  assert.match(source, /toValue: 0/);
  assert.match(source, /SWIPE_FADE_OUT_MS/);
  assert.match(source, /resetSwipeTranslation\(\)/);
  assert.match(source, /toValue: 1/);
  assert.match(source, /SWIPE_FADE_IN_MS/);
  assert.doesNotMatch(source, /setTimeout/);
  assert.doesNotMatch(source, /SWIPE_ACTION_DELAY_MS/);
  assert.doesNotMatch(source, /TASK_ROW_SWIPE_IDLE_DISARM_MS/);
  assert.doesNotMatch(source, /Swipeable/);
});

test("task row status swipes require a deliberate long-press arm", () => {
  const source = readFileSync(
    resolve(mobileRoot, "src/components/task-row.tsx"),
    "utf8",
  );

  assert.match(source, /useSyncExternalStore/);
  assert.match(source, /let taskRowSwipeArmedTaskId: string \| null = null/);
  assert.match(source, /const armedTaskRowId = useTaskRowSwipeArmedTaskId\(\)/);
  assert.match(source, /const swipeArmed = armedTaskRowId === task\.id/);
  assert.match(source, /const isDimmedByArmedTask =\s*armedTaskRowId !== null && armedTaskRowId !== task\.id/);
  assert.match(source, /delayLongPress=\{TASK_ROW_SWIPE_ARM_DELAY_MS\}/);
  assert.match(source, /onLongPress=\{armSwipeGestures\}/);
  assert.match(source, /onPressIn=\{handleRowPressIn\}/);
  assert.match(source, /onPressOut=\{handleRowPressOut\}/);
  assert.match(source, /onHandlerStateChange=\{handleSwipeStateChange\}/);
  assert.match(source, /function armSwipeGestures\(\)/);
  assert.match(source, /setSwipeArmedState\(true\)/);
  assert.match(source, /if \(swipeArmed\) \{/);
  assert.match(source, /setSwipeArmedState\(false\)/);
  assert.match(source, /const swipePointerHeldRef = useRef\(false\)/);
  assert.match(source, /const swipePanTrackingRef = useRef\(false\)/);
  assert.match(source, /function scheduleSwipeDisarm\(\)/);
  assert.match(source, /if \(swipePointerHeldRef\.current \|\| swipePanTrackingRef\.current\) return/);
  assert.match(source, /disarmSwipeGestures\(\)/);
  assert.match(source, /function handleRowPressIn\(\)/);
  assert.match(source, /function handleRowPressOut\(\)/);
  assert.match(source, /if \(swipePanTrackingRef\.current\) return/);
  assert.match(source, /state === State\.BEGAN/);
  assert.match(source, /swipePointerHeldRef\.current = true/);
  assert.match(source, /swipePanTrackingRef\.current = true/);
  assert.match(source, /swipePointerHeldRef\.current = false/);
  assert.match(source, /swipePanTrackingRef\.current = false/);
  assert.match(source, /style=\{\{ opacity: isDimmedByArmedTask \? TASK_ROW_DIMMED_OPACITY : 1 \}\}/);
  assert.doesNotMatch(source, /function ArmedSwipeHint/);
  assert.doesNotMatch(source, /border-l-primary bg-primary\/10 active:bg-primary\/15/);
  assert.doesNotMatch(source, /pl-16 pr-16/);
});
