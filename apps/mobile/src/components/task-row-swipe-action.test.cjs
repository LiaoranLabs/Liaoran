const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadSwipeAction() {
  const sourcePath = resolve(mobileRoot, "src/components/task-row-swipe-action.ts");
  assert.ok(
    existsSync(sourcePath),
    "src/components/task-row-swipe-action.ts should define swipe action commits",
  );
  const source = readFileSync(sourcePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require,
  };

  vm.runInNewContext(outputText, sandbox, {
    filename: "task-row-swipe-action.ts",
  });
  return mod.exports;
}

function createTimerHarness() {
  const timers = [];
  const cleared = [];
  return {
    timers,
    cleared,
    scheduler: {
      setTimeout(callback, ms) {
        const id = timers.length + 1;
        timers.push({ id, callback, ms });
        return id;
      },
      clearTimeout(id) {
        cleared.push(id);
      },
    },
  };
}

test("swipe action fallback commits the server mutation when animation callbacks do not return", () => {
  const { createTaskRowSwipeActionCommitter } = loadSwipeAction();
  const calls = [];
  const harness = createTimerHarness();

  const committer = createTaskRowSwipeActionCommitter(
    () => calls.push("commit"),
    650,
    harness.scheduler,
  );

  assert.equal(harness.timers.length, 1);
  assert.equal(harness.timers[0].ms, 650);
  harness.timers[0].callback();
  committer.commit();

  assert.deepEqual(calls, ["commit"]);
  assert.deepEqual(harness.cleared, [1]);
});

test("normal swipe completion clears fallback and commits exactly once", () => {
  const { createTaskRowSwipeActionCommitter } = loadSwipeAction();
  const calls = [];
  const harness = createTimerHarness();

  const committer = createTaskRowSwipeActionCommitter(
    () => calls.push("commit"),
    650,
    harness.scheduler,
  );

  committer.commit();
  harness.timers[0].callback();

  assert.deepEqual(calls, ["commit"]);
  assert.deepEqual(harness.cleared, [1]);
});
