const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadLocalFirst() {
  let current = { userId: "user-1", space: { id: "org_a", role: "editor" }, epoch: 1, switching: false };
  const calls = [];
  const localDb = { getEntityRow: () => ({ id: "task-1" }), enqueueLocalChanges: async (rows) => calls.push(["db", rows]) };
  const sync = { enqueueChanges: async (rows) => calls.push(["sync", rows]) };
  const mod = { exports: {} };
  const source = ts.transpileModule(readFileSync(resolve(__dirname, "local-first.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: (request) => {
    if (request === "./crypto-polyfill") return {};
    if (request === "@liaoran/shared") return { createLocalFirstClient: (client) => client };
    if (request === "react") return {};
    if (request === "../offline/runtime") return { localDb, offlineRuntime: sync };
    if (request === "../stores/space-store") return {
      getSpaceSnapshot: () => current,
      canWriteSpace: () => !current.switching && current.space.role !== "viewer",
    };
    throw new Error(request);
  } });
  return { ...mod.exports, calls, update: (patch) => { current = { ...current, ...patch }; } };
}

test("an old local mutation client cannot write into a newly selected organization", async () => {
  const runtime = loadLocalFirst();
  const old = runtime.getScopedLocalFirstClient();
  runtime.update({ space: { id: "org_b", role: "editor" }, epoch: 2 });
  assert.throws(() => old.sync.enqueueChanges([{}]), /account or team has changed/);
  assert.throws(() => old.db.enqueueLocalChanges([{}]), /account or team has changed/);
  assert.equal(runtime.calls.length, 0);
});

test("viewer and transitioning spaces reject changes before reaching the local outbox", async () => {
  const runtime = loadLocalFirst();
  runtime.update({ space: { id: "org_a", role: "viewer" } });
  const viewer = runtime.getScopedLocalFirstClient();
  await assert.rejects(viewer.sync.enqueueChanges([{}]), /read-only/);
  await assert.rejects(viewer.db.enqueueLocalChanges([{}]), /read-only/);
  assert.equal(viewer.db.getEntityRow().id, "task-1");
  runtime.update({ space: { id: "org_a", role: "editor" }, switching: true });
  const switching = runtime.getScopedLocalFirstClient();
  await assert.rejects(switching.sync.enqueueChanges([{}]), /read-only/);
  assert.equal(runtime.calls.length, 0);
});
