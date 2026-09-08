const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");
const reactNativeRequire = createRequire(require.resolve("react-native/package.json"));
const { AbortController: NativeAbortController } = reactNativeRequire(
  "abort-controller/dist/abort-controller",
);

function testBothRuntimes(name, run) {
  for (const [runtime, Controller] of [
    ["Node", AbortController],
    ["React Native", NativeAbortController],
  ]) {
    test(`${name} [${runtime}]`, () => run(Controller));
  }
}

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

function loadRequestGate(AbortController) {
  const source = readFileSync(
    resolve(mobileRoot, "src/api/request-gate.ts"),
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
    {
      AbortController,
      module: mod,
      exports: mod.exports,
      require,
    },
    { filename: "request-gate.ts" },
  );
  return mod.exports;
}

async function rejectsAsPaused(promise) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.name, "ApiRequestsPausedError");
    assert.equal(
      error.message,
      "API requests are paused during an authentication transition",
    );
    return true;
  });
}

testBothRuntimes("pausing aborts and drains active requests while rejecting new public requests", async (AbortController) => {
  const gate = loadRequestGate(AbortController);
  const releaseSettlement = deferred();
  let activeSignal;
  let publicRequestRan = false;
  const activeRequest = gate.runApiRequest(
    (signal) =>
      new Promise((_resolve, reject) => {
        activeSignal = signal;
        signal.addEventListener("abort", () => {
          void releaseSettlement.promise.then(() => reject(signal.reason));
        });
      }),
  );

  const lease = gate.pauseApiRequests();

  assert.equal(activeSignal.aborted, true);
  assert.equal(activeSignal.reason.name, "ApiRequestsPausedError");

  let drained = false;
  const drain = lease.waitForDrain().then(() => {
    drained = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(drained, false);

  await rejectsAsPaused(
    gate.runApiRequest(async () => {
      publicRequestRan = true;
    }),
  );
  assert.equal(publicRequestRan, false);

  releaseSettlement.resolve();
  await rejectsAsPaused(activeRequest);
  await drain;
  assert.equal(drained, true);

  lease.release();
  assert.equal(await gate.runApiRequest(async () => "resumed"), "resumed");
});

testBothRuntimes("only the newest nested pause lease can run transition requests", async (AbortController) => {
  const gate = loadRequestGate(AbortController);
  const olderLease = gate.pauseApiRequests();
  const newerLease = gate.pauseApiRequests();
  let olderRequestRan = false;

  await rejectsAsPaused(
    olderLease.run(async () => {
      olderRequestRan = true;
    }),
  );
  assert.equal(olderRequestRan, false);
  assert.equal(await newerLease.run(async () => "newest"), "newest");

  newerLease.release();
  await rejectsAsPaused(
    olderLease.run(async () => {
      olderRequestRan = true;
    }),
  );
  assert.equal(olderRequestRan, false);

  olderLease.release();
  assert.equal(await gate.runApiRequest(async () => "public"), "public");
});

testBothRuntimes("pause lifecycle resumes observers only after every nested lease releases", (AbortController) => {
  const gate = loadRequestGate(AbortController);
  const snapshots = [];
  const unsubscribe = gate.subscribeApiRequestGate(({ paused, epoch }) => {
    snapshots.push([paused, epoch]);
  });

  const older = gate.pauseApiRequests();
  const newer = gate.pauseApiRequests();
  older.release();
  assert.deepEqual(snapshots, [
    [false, 0],
    [true, 1],
    [true, 2],
  ]);

  newer.release();
  assert.deepEqual(snapshots.at(-1), [false, 2]);
  unsubscribe();
});

testBothRuntimes("resume waiter does not resolve while an older lease still holds the gate", async (AbortController) => {
  const gate = loadRequestGate(AbortController);
  const older = gate.pauseApiRequests();
  const newer = gate.pauseApiRequests();
  let resumed = false;
  const waiting = gate.waitForApiRequestsResumed().then(() => {
    resumed = true;
  });

  newer.release();
  await Promise.resolve();
  assert.equal(resumed, false);

  older.release();
  await waiting;
  assert.equal(resumed, true);
});
