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

// Minimal navigator.locks: request() resolves when the callback's returned
// promise settles; a held lock defers queued requests until release().
function fakeWebLocks(initiallyHeld) {
  const state = { held: initiallyHeld, queue: [] };
  function grant(callback) {
    state.held = true;
    return Promise.resolve(callback({ name: "lock" })).finally(() => {
      state.held = false;
      const next = state.queue.shift();
      if (next) next();
    });
  }
  return {
    release() {
      state.held = false;
      const next = state.queue.shift();
      if (next) next();
    },
    locks: {
      request(_name, options, callback) {
        if (!state.held) return grant(callback);
        if (options && options.ifAvailable) {
          return Promise.resolve(callback(null));
        }
        return new Promise((resolve) => {
          state.queue.push(() => resolve(grant(callback)));
        });
      },
    },
  };
}

function loadRuntime(
  startAttempts,
  extraGlobals = {},
  fileWrite = async () => {},
) {
  const source = readFileSync(
    resolve(mobileRoot, "src/offline/runtime.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const calls = [];
  const boundApis = [];
  let selectedEpoch = 0;
  let selectedSpace = null;
  let selectedUserId = null;
  let databaseName = null;
  const localDb = {
    close: async () => calls.push("db.close"),
    pauseSync: async () => undefined,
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
      ...extraGlobals,
      clearInterval: () => undefined,
      setInterval: () => 1,
      module: mod,
      exports: mod.exports,
      require: (request) => {
        if (request === "@liaoran/shared") {
          return {
            createLocalDb: () => localDb,
            createLocalFirstSyncRuntime: ({ api }) => { boundApis.push(api); return offlineRuntime; },
          };
        }
        if (request === "expo-file-system") {
          return {
            File: class {
              constructor(directory, filename) {
                this.uri = `${directory}/${filename}`;
              }
              create() {}
              write(bytes) {
                return fileWrite(bytes);
              }
            },
            Paths: { cache: "cache" },
          };
        }
        if (request === "react-native") {
          return {
            Platform: { OS: "ios" },
            AppState: {
              addEventListener: () => ({ remove: () => undefined }),
            },
          };
        }
        if (request === "../api/client") return { apiForSpace: (scope) => ({ scope, readOnly: scope.space?.role === "viewer" }) };
        if (request === "../stores/space-store")
          return {
            bindSpaceAccount: async (userId) => { selectedUserId = userId; },
            getSpaceSnapshot: () => ({ userId: selectedUserId, space: selectedSpace, epoch: selectedEpoch, switching: false }),
            canWriteSpace: () => true,
          };
        if (request === "./sqlite-adapter") {
          return {
            createExpoSqliteAdapter: (params) => {
              databaseName = params.databaseName;
              return { exportDatabase: async () => Uint8Array.of(1, 2, 3) };
            },
            retainOnlyReplicaDatabase: async () => undefined,
          };
        }
        return require(request);
      },
    },
    { filename: "runtime.ts" },
  );
  return { ...mod.exports, calls, boundApis, getDatabaseName: () => databaseName(), setSpace: (space) => { selectedSpace = space; selectedEpoch++; } };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("a native SQLite export waits until the file is written", async () => {
  const start = deferred();
  const write = deferred();
  const runtime = loadRuntime([start], {}, () => write.promise);
  start.resolve();
  await runtime.bindOfflineUser("user-A");

  let completed = false;
  const exported = runtime.exportOfflineSqlite().then((result) => {
    completed = true;
    return result;
  });
  await flush();
  assert.equal(completed, false);

  write.resolve();
  assert.ok((await exported).uri.startsWith("cache/"));
});

test("a stale boot completion cannot stop the remounted runtime", async () => {
  const first = deferred();
  const second = deferred();
  const runtime = loadRuntime([first, second]);

  const binding = runtime.bindOfflineUser("user-A");
  await flush();
  const stopping = runtime.stopOffline();
  const remounted = runtime.bootOffline();
  await flush();
  assert.equal(
    runtime.calls.filter((call) => call === "runtime.start").length,
    2,
  );

  first.resolve();
  await binding;
  await stopping;
  assert.equal(
    runtime.calls.filter((call) => call === "runtime.stop").length,
    2,
  );

  second.resolve();
  await remounted;
  assert.equal(
    runtime.calls.filter((call) => call === "runtime.stop").length,
    2,
  );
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
  assert.equal(
    runtime.calls.filter((call) => call === "runtime.start").length,
    2,
  );

  second.resolve();
  await remounted;
});

test("boot acquires the web replica lock and starts normally", async () => {
  const attempt = deferred();
  const { locks } = fakeWebLocks(false);
  const runtime = loadRuntime([attempt], { navigator: { locks } });

  const binding = runtime.bindOfflineUser("user-A");
  await flush();
  assert.equal(
    runtime.calls.filter((call) => call === "runtime.start").length,
    1,
  );
  attempt.resolve();
  await binding;
});

test("a tab that does not own the replica lock stays online-only", async () => {
  const { locks } = fakeWebLocks(true);
  const runtime = loadRuntime([], { navigator: { locks } });

  await assert.rejects(
    runtime.bindOfflineUser("user-A"),
    /owned by another tab/,
  );
  assert.equal(
    runtime.calls.filter((call) => call === "runtime.start").length,
    0,
  );
});

test("a queued tab boots its replica when the owner releases the lock", async () => {
  const attempt = deferred();
  const owner = fakeWebLocks(true);
  const runtime = loadRuntime([attempt], { navigator: { locks: owner.locks } });

  await assert.rejects(
    runtime.bindOfflineUser("user-A"),
    /owned by another tab/,
  );

  owner.release();
  await flush();
  assert.equal(
    runtime.calls.filter((call) => call === "runtime.start").length,
    1,
  );
  attempt.resolve();
  await flush();
});


test("organization replicas keep separate databases while preserving the existing personal database name", async () => {
  const attempts = [deferred(), deferred(), deferred()];
  for (const attempt of attempts) attempt.resolve();
  const runtime = loadRuntime([...attempts]);
  await runtime.bindOfflineUser("user-A");
  assert.equal(runtime.getDatabaseName(), "liaoran-local-db-user-A-v1.sqlite3");
  runtime.setSpace({ id: "org_team", kind: "organization", name: "Team", role: "editor" });
  await runtime.bindOfflineUser("user-A");
  assert.equal(runtime.getDatabaseName(), "liaoran-local-db-user-A-space-org_team-v1.sqlite3");
  runtime.setSpace(null);
  await runtime.bindOfflineUser("user-A");
  assert.equal(runtime.getDatabaseName(), "liaoran-local-db-user-A-v1.sqlite3");
  assert.equal(runtime.calls.filter((call) => call === "runtime.start").length, 3);
});

test("role transitions and explicit recovery rebuild the immutable API while keeping the same actor and replica", async () => {
  const attempts = [deferred(), deferred(), deferred(), deferred()];
  for (const attempt of attempts) attempt.resolve();
  const runtime = loadRuntime([...attempts]);
  for (const role of ["viewer", "editor", "owner", "owner"]) {
    runtime.setSpace({ id: "org_team", kind: "organization", name: "Team", role });
    await runtime.bindOfflineUser("user-A");
    assert.equal(runtime.getDatabaseName(), "liaoran-local-db-user-A-space-org_team-v1.sqlite3");
  }
  const replicas = runtime.boundApis.filter((api) => api.scope.userId === "user-A");
  assert.equal(replicas.length, 4);
  assert.deepEqual(replicas.map((api) => api.readOnly), [true, false, false, false]);
  assert.equal(replicas[0].scope.space.role, "viewer");
  assert.notEqual(replicas[0], replicas[1]);
  assert.notEqual(replicas[2], replicas[3]);
  assert.ok(replicas.every((api) => api.scope.space.id === "org_team"));
  assert.equal(runtime.calls.filter((call) => call === "runtime.start").length, 4);
});
