const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("the active tab pill flows with a liquid-glass spring", () => {
  const source = readMobileSource("src/components/liquid-tab-bar.ts" + "x");

  // Apple liquid glass: a real backdrop-blur surface.
  assert.match(source, /from "expo-blur"/);
  assert.match(source, /<BlurView/);

  // Flow A -> B is a spring (with overshoot), animating the fractional
  // tab index the pill renders at, applied as a translate.
  assert.match(source, /withSpring\(\s*state\.index/);
  assert.match(source, /translateX/);

  // Liquid elongation: stretches toward the direction of travel (scaleX
  // driven by the gap between current position and target).
  assert.match(source, /position\.value - target\.value/);
  assert.match(source, /scaleX/);
});

test("the glass surface is memoized so a tab change does not re-create the blur", () => {
  const source = readMobileSource("src/components/liquid-tab-bar.ts" + "x");

  // Re-rendering a BlurView re-creates the native blur and flashes — the
  // glass must be memoized and only move via the reanimated transform.
  assert.match(source, /const GlassPill = memo\(/);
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
