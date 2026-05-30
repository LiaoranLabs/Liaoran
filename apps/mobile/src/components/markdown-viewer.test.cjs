const assert = require("node:assert/strict");
const Module = require("node:module");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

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
