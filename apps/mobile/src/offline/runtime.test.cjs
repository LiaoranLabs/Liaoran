const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function deferred() {
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((resolvePromiseValue, rejectPromiseValue) => {
    resolvePromise = resolvePromiseValue;
    rejectPromise = rejectPromiseValue;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

function loadRuntime(startAttempts) {
  const source = readFileSync(resolve(mobileRoot, "src/offline/runtime.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const calls = [];
  const localDb = {
    close: async () => calls.push("db.close"),
    unload: async () => calls.push("db.unload"),
    flush: async () => undefined,
  };
  const offlineRuntime = {
    status: {
      subscribe: () => () => undefined,
      getSnapshot: () => ({ isOnline: true, pendingCount: 0 }),
    },
    start: async () => {
      const attempt = startAttempts.shift();
      calls.push("runtime.start");
      if (!attempt) throw new Error("unexpected start");
      await attempt.promise;
    },
    stop: () => calls.push("runtime.stop"),
    clear: async () => undefined,
    requestDrain: () => undefined,
    reconcile: () => undefined,
  };
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    {
      clearInterval: () => undefined,
      setInterval: () => 1,
      module: mod,
      exports: mod.exports,
      require: (request) => {
        if (request === "@liaoran/shared") {
          return {
            createLocalDb: () => localDb,
            createLocalFirstSyncRuntime: () => offlineRuntime,
          };
        }
        if (request === "expo-file-system") {
          return { File: class {}, Paths: { cache: "cache" } };
        }
        if (request === "react-native") {
          return {
            AppState: {
              addEventListener: () => ({ remove: () => undefined }),
            },
          };
        }
        if (request === "../api/client") return { api: {} };
        if (request === "./sqlite-adapter") {
          return { createExpoSqliteAdapter: () => ({}) };
        }
        return require(request);
      },
    },
    { filename: "runtime.ts" },
  );
  return { ...mod.exports, calls };
}

async function flush() {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
}

test("a stale boot completion cannot stop the remounted runtime", async () => {
  const first = deferred();
  const second = deferred();
  const runtime = loadRuntime([first, second]);

  const binding = runtime.bindOfflineUser("user-A");
  await flush();
  const stopping = runtime.stopOffline();
  const remounted = runtime.bootOffline();
  await flush();
  assert.equal(runtime.calls.filter((call) => call === "runtime.start").length, 2);

  first.resolve();
  await binding;
  await stopping;
  assert.equal(runtime.calls.filter((call) => call === "runtime.stop").length, 2);

  second.resolve();
  await remounted;
  assert.equal(runtime.calls.filter((call) => call === "runtime.stop").length, 2);
});

test("a stale boot failure cannot clear the newer boot promise", async () => {
  const first = deferred();
  const second = deferred();
  const runtime = loadRuntime([first, second]);

  const binding = runtime.bindOfflineUser("user-A");
  await flush();
  void binding.catch(() => undefined);
  const stopping = runtime.stopOffline();
  const remounted = runtime.bootOffline();
  await flush();

  first.reject(new Error("old restore failed"));
  await assert.rejects(binding, /old restore failed/);
  await stopping;
  assert.equal(runtime.bootOffline(), remounted);
  assert.equal(runtime.calls.filter((call) => call === "runtime.start").length, 2);

  second.resolve();
  await remounted;
});
