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
  assert.match(source, /const SWIPE_FADE_OUT_MS = 150/);
  assert.match(source, /const SWIPE_FADE_IN_MS = 120/);
  assert.match(source, /function ActionPane/);
  assert.match(source, /progress\.interpolate/);
  assert.match(source, /dragX\.interpolate/);
  assert.match(source, /opacity: iconOpacity/);
  assert.match(source, /\{ scale: iconScale \}/);
  assert.match(source, /\{ translateX: iconTranslateX \}/);
  assert.match(source, /style=\{\{ width: ACTION_PANE_WIDTH \}\}/);
  assert.match(source, /friction=\{1\.35\}/);
  assert.match(source, /leftThreshold=\{56\}/);
  assert.match(source, /rightThreshold=\{56\}/);
  assert.match(source, /overshootLeft=\{false\}/);
  assert.match(source, /overshootRight=\{false\}/);
  assert.match(source, /useNativeAnimations/);
  assert.match(source, /<Animated\.View style=\{\{ opacity: rowOpacity \}\}>/);
  assert.match(source, /Animated\.timing\(rowOpacity/);
  assert.match(source, /toValue: 0/);
  assert.match(source, /SWIPE_FADE_OUT_MS/);
  assert.match(source, /swipeRef\.current\?\.reset\(\)/);
  assert.match(source, /toValue: 1/);
  assert.match(source, /SWIPE_FADE_IN_MS/);
  assert.doesNotMatch(source, /setTimeout\(\(\) =>/);
  assert.doesNotMatch(source, /SWIPE_ACTION_DELAY_MS/);
});
