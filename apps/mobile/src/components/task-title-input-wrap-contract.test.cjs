const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

function expectWrappingTitleInput(inputSource, styleSource) {
  assert.match(inputSource, /multiline/);
  assert.match(inputSource, /lineBreakStrategyIOS="standard"/);
  assert.match(inputSource, /lineBreakModeIOS="char"/);
  assert.match(inputSource, /textBreakStrategy="highQuality"/);
  assert.match(inputSource, /className="[^"]*\bw-full\b[^"]*\bmin-w-0\b/);
  assert.match(styleSource, /titleInput:\s*\{[\s\S]*?width:\s*"100%"/);
  assert.match(styleSource, /titleInput:\s*\{[\s\S]*?maxWidth:\s*"100%"/);
  assert.match(styleSource, /titleInput:\s*\{[\s\S]*?alignSelf:\s*"stretch"/);
  assert.match(styleSource, /titleInput:\s*\{[\s\S]*?flexShrink:\s*1/);
  assert.match(styleSource, /scrollContent:\s*\{[\s\S]*?width:\s*"100%"/);
  assert.match(styleSource, /stretchWidth:\s*\{[\s\S]*?alignSelf:\s*"stretch"/);
}

test("mobile task detail title input wraps instead of extending off-screen", () => {
  const source = readMobileSource("app/tasks/[id].tsx");
  const inputSource = source.slice(
    source.indexOf("function AutoGrowingTitleInput"),
    source.indexOf("export default function TaskDetail"),
  );
  const styleSource = source.slice(
    source.indexOf("const taskDetailStyles"),
    source.indexOf("function buildSuffix"),
  );
  const screenSource = source.slice(source.indexOf("<KeyboardAwareScrollView"));

  expectWrappingTitleInput(inputSource, styleSource);
  assert.match(inputSource, /scrollEnabled=\{false\}/);
  assert.match(inputSource, /style=\{\[taskDetailStyles\.titleInput,\s*\{\s*minHeight:\s*height\s*\}\]\}/);
  assert.doesNotMatch(inputSource, /style=\{\{\s*height/);
  assert.match(screenSource, /contentContainerStyle=\{taskDetailStyles\.scrollContent\}/);
  assert.match(screenSource, /className="w-full min-w-0 p-4"/);
  assert.match(screenSource, /style=\{taskDetailStyles\.stretchWidth\}/);
});

test("mobile capture task title input wraps instead of extending off-screen", () => {
  const source = readMobileSource("app/capture.tsx");
  const inputSource = source.slice(
    source.indexOf("ref={inputRef}"),
    source.indexOf("{parsed.tokens.length > 0"),
  );
  const styleSource = source.slice(
    source.indexOf("const captureStyles"),
    source.indexOf("function lowerKey"),
  );

  expectWrappingTitleInput(inputSource, styleSource);
  assert.match(inputSource, /scrollEnabled=\{false\}/);
  assert.match(inputSource, /style=\{captureStyles\.titleInput\}/);
  assert.match(source, /contentContainerStyle=\{captureStyles\.scrollContent\}/);
  assert.match(source, /className="w-full min-w-0 px-4 py-3"/);
  assert.match(source, /style=\{captureStyles\.stretchWidth\}/);
});
