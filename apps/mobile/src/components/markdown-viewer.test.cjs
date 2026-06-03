const assert = require("node:assert/strict");
const Module = require("node:module");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function readMarkdownViewerSource() {
  return readFileSync(
    resolve(mobileRoot, "src/components/markdown-viewer.tsx"),
    "utf8",
  );
}

function loadMarkdownViewer() {
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "react-native") {
      return {
        Linking: { openURL: () => Promise.resolve() },
        Text: "Text",
        View: "View",
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const source = readFileSync(
      resolve(mobileRoot, "src/components/markdown-viewer.helpers.tsx"),
      "utf8",
    );
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    });
    const mod = { exports: {} };
    new Function("require", "exports", "module", outputText)(
      require,
      mod.exports,
      mod,
    );
    return mod.exports;
  } finally {
    Module._load = originalLoad;
  }
}

test("normalizeViewChildren wraps literal markdown text before rendering under View", () => {
  const { normalizeViewChildren } = loadMarkdownViewer();

  const children = normalizeViewChildren(["\n  ", "name: autoplan"], "body");

  assert.equal(children.length, 1);
  assert.equal(children[0].type, "Text");
  assert.equal(children[0].props.className, "body");
  assert.equal(children[0].props.children, "name: autoplan");
});

test("native markdown maps GFM footnote tags to React Native components", () => {
  const source = readMarkdownViewerSource();

  assert.match(source, /sup: \(\{ children \}\) =>/);
  assert.match(source, /section: \(\{ children \}\) =>/);
  assert.match(source, /sub: \(\{ children \}\) =>/);
});

test("native markdown renders image nodes with a block-safe React Native Image", () => {
  const source = readMarkdownViewerSource();

  assert.match(source, /import \{ Image, Linking, Text, View \} from "react-native";/);
  assert.match(source, /function isRenderableImageUri\(/);
  assert.match(source, /function hasMarkdownImageChild\(/);
  assert.match(source, /function MarkdownImage\(/);
  assert.match(source, /function MarkdownTextContainer\(/);
  assert.match(source, /source=\{\{ uri: src \}\}/);
  assert.match(source, /accessibilityLabel=\{alt \|\| undefined\}/);
  assert.match(source, /p: \(\{ children \}\) => \(\s*<MarkdownTextContainer[\s\S]*className="gap-1\.5"[\s\S]*textClassName=\{textClassName\}/);
  assert.match(source, /li: \(\{ children \}\) => \(\s*<MarkdownTextContainer[\s\S]*className="gap-1"[\s\S]*textClassName=\{textClassName\}/);
  assert.match(source, /img: \(\{ alt, src \}\) => \(\s*<MarkdownImage/);
});

test("native markdown keeps text-only paragraphs inline", () => {
  const source = readMarkdownViewerSource();

  assert.match(source, /if \(!hasMarkdownImageChild\(children\)\) \{[\s\S]*<TextBlock className=\{textClassName\}>\{children\}<\/TextBlock>/);
});
