const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadFileList() {
  const source = readFileSync(
    resolve(mobileRoot, "src/lib/file-list.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports },
    { filename: "file-list.ts" },
  );
  return mod.exports;
}

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

test("sortFileEntries works without Array.prototype.toSorted", () => {
  const originalToSorted = Array.prototype.toSorted;
  try {
    delete Array.prototype.toSorted;
    const { sortFileEntries } = loadFileList();
    const entries = [
      { name: "beta.txt", type: "file" },
      { name: "zeta", type: "directory" },
      { name: "alpha", type: "directory" },
    ];

    const sorted = sortFileEntries(entries);

    assert.deepEqual(normalize(sorted.map((entry) => entry.name)), [
      "alpha",
      "zeta",
      "beta.txt",
    ]);
    assert.deepEqual(normalize(entries.map((entry) => entry.name)), [
      "beta.txt",
      "zeta",
      "alpha",
    ]);
  } finally {
    if (originalToSorted) Array.prototype.toSorted = originalToSorted;
  }
});
