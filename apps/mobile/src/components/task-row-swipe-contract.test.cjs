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
  assert.match(source, /const SWIPE_SETTLE_MS = 90/);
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
  assert.match(source, /Animated\.timing\(swipeTranslateX/);
  assert.match(source, /toValue: side === "right" \? ACTION_PANE_WIDTH : -ACTION_PANE_WIDTH/);
  assert.match(source, /duration: SWIPE_SETTLE_MS/);
  assert.match(source, /type SwipeActionSide = "left" \| "right"/);
  assert.match(source, /const \[swipeVisualStatus, setSwipeVisualStatus\] =\s*useState<TaskStatus \| null>\(null\)/);
  assert.match(source, /const rawStatus = task\.status as TaskStatus/);
  assert.match(source, /const status = swipeVisualStatus \?\? rawStatus/);
  assert.match(source, /rawStatus === "archived" \? onDelete : onArchive/);
  assert.match(source, /rawStatus === "done" \? onUncomplete : onComplete/);
  assert.match(source, /const \[confirmingSwipeSide, setConfirmingSwipeSide\] =\s*useState<SwipeActionSide \| null>\(null\)/);
  assert.match(source, /function getSwipeActionPreviewStatus/);
  assert.match(source, /return rawStatus === "done" \? "inbox" : "done"/);
  assert.match(source, /return "archived"/);
  assert.match(source, /function runSwipeAction\(\s*handler: \(\(\) => void\) \| undefined,\s*side: SwipeActionSide,\s*\)/);
  assert.match(source, /const previewStatus = getSwipeActionPreviewStatus\(side\)/);
  assert.match(source, /setConfirmingSwipeSide\(side\)/);
  assert.match(source, /if \(previewStatus\) setSwipeVisualStatus\(previewStatus\)/);
  assert.match(source, /if \(swipeActionInFlightRef\.current\) return;\s*resetSwipeTranslation\(\);/);
  assert.match(source, /setConfirmingSwipeSide\(null\)/);
  assert.match(source, /runSwipeAction\(swipeRightHandler, "right"\)/);
  assert.match(source, /runSwipeAction\(swipeLeftHandler, "left"\)/);
  assert.match(source, /const showSwipeActionPanes =\s*!isDimmedByArmedTask &&\s*\(swipeArmed \|\| confirmingSwipeSide !== null\)/);
  assert.match(source, /const showSwipeRightAction =\s*showSwipeActionPanes &&\s*swipeRightHandler != null &&\s*\(confirmingSwipeSide === null \|\| confirmingSwipeSide === "right"\)/);
  assert.match(source, /const showSwipeLeftAction =\s*showSwipeActionPanes &&\s*swipeLeftHandler != null &&\s*\(confirmingSwipeSide === null \|\| confirmingSwipeSide === "left"\)/);
  assert.match(source, /\{showSwipeRightAction && renderSwipeRight\(\)\}/);
  assert.match(source, /\{showSwipeLeftAction && renderSwipeLeft\(\)\}/);
  assert.match(source, /resetSwipeTranslation\(\(\) => \{/);
  assert.match(source, /handler\(\)/);
  assert.match(source, /if \(swipeVisualStatus !== null && rawStatus === swipeVisualStatus\)/);
  assert.match(source, /if \(!handler\) \{\s*resetSwipeTranslation\(\);\s*scheduleSwipeDisarm\(\);\s*return;\s*\}/);
  assert.doesNotMatch(source, /resetSwipeTranslation\(\);\n    if \(translationX >= SWIPE_ACTION_THRESHOLD\)/);
  assert.doesNotMatch(source, /rowOpacity/);
  assert.doesNotMatch(source, /SWIPE_FADE_/);
  assert.doesNotMatch(source, /setTimeout/);
  assert.doesNotMatch(source, /SWIPE_ACTION_DELAY_MS/);
  assert.doesNotMatch(source, /TASK_ROW_SWIPE_IDLE_DISARM_MS/);
  assert.doesNotMatch(source, /Swipeable/);

  const previewIndex = source.indexOf(
    "if (previewStatus) setSwipeVisualStatus(previewStatus);",
  );
  const disarmIndex = source.indexOf("setSwipeArmedState(false);", previewIndex);
  const resetIndex = source.indexOf("resetSwipeTranslation(() => {", previewIndex);
  assert.ok(previewIndex >= 0);
  assert.ok(disarmIndex > previewIndex);
  assert.ok(resetIndex > disarmIndex);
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
  assert.match(source, /const showSwipeActionPanes =\s*!isDimmedByArmedTask &&\s*\(swipeArmed \|\| confirmingSwipeSide !== null\)/);
  assert.match(source, /const showSwipeRightAction =\s*showSwipeActionPanes &&\s*swipeRightHandler != null/);
  assert.match(source, /const showSwipeLeftAction =\s*showSwipeActionPanes &&\s*swipeLeftHandler != null/);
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
