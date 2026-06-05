const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("the indicator flows as glass and settles into a solid block", () => {
  const source = readMobileSource("src/components/liquid-tab-bar.ts" + "x");

  // Glass while moving (memoized so a tab change never re-creates blur).
  assert.match(source, /from "expo-blur"/);
  assert.match(source, /<BlurView/);
  assert.match(source, /const GlassLayer = memo\(/);

  // Spring flow with a two-axis liquid swell (bulges in X and Y mid-flow).
  assert.match(source, /withSpring\(\s*state\.index/);
  assert.match(source, /translateX/);
  assert.match(source, /scaleX/);
  assert.match(source, /scaleY/);

  // Motion signal drives a glass<->solid crossfade: glass opacity tracks
  // |position - target|, the solid block is its inverse.
  assert.match(source, /position\.value - target\.value/);
  assert.match(source, /SOLID_OPACITY/);
});

test("a tab change fires a haptic tick", () => {
  const source = readMobileSource("src/components/liquid-tab-bar.ts" + "x");

  assert.match(source, /from "expo-haptics"/);
  assert.match(source, /Haptics\.impactAsync/);
  // Only on an actual transition, never on a re-tap of the focused tab.
  assert.match(source, /if \(focused \|\| event\.defaultPrevented\) return;/);
});

test("the tabs layout renders the liquid tab bar", () => {
  const source = readMobileSource("app/(tabs)/_layout.tsx");

  assert.match(
    source,
    /tabBar=\{\(props\) => <LiquidTabBar \{\.\.\.props\} theme=\{theme\} \/>\}/,
  );
});
