const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadDateTimePickerEvent() {
  const source = readFileSync(
    resolve(mobileRoot, "src/lib/date-time-picker-event.ts"),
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
    { filename: "date-time-picker-event.ts" },
  );
  return mod.exports;
}

test("android date picker commits only set events", () => {
  const {
    shouldCommitAndroidDateTimePickerEvent,
    shouldCloseAndroidDateTimePickerEvent,
  } = loadDateTimePickerEvent();

  assert.equal(
    shouldCommitAndroidDateTimePickerEvent({ type: "set" }),
    true,
  );
  assert.equal(
    shouldCommitAndroidDateTimePickerEvent({ type: "dismissed" }),
    false,
  );
  assert.equal(
    shouldCommitAndroidDateTimePickerEvent({ type: "neutralButtonPressed" }),
    false,
  );
  assert.equal(shouldCommitAndroidDateTimePickerEvent({}), true);

  assert.equal(shouldCloseAndroidDateTimePickerEvent({ type: "set" }), true);
  assert.equal(
    shouldCloseAndroidDateTimePickerEvent({ type: "dismissed" }),
    true,
  );
  assert.equal(shouldCloseAndroidDateTimePickerEvent({}), false);
});
