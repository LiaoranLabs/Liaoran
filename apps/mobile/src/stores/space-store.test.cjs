const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

function loadStore(storage = {}) {
  const mod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(resolve(__dirname, "space-store.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: mod, exports: mod.exports, require: (request) => {
    if (request === "react") return {};
    if (request === "@liaoran/shared") return {
        canManageSpace: (role) => role === "owner",
        spaceRequestHeaders: (id) => (id ? { "X-Liaoran-Space": id } : {}),
        withSpaceQuery: (path) => path,
      };
    if (request === "../lib/secure-storage") return { getItemAsync: async () => null, setItemAsync: async () => {}, ...storage };
    throw new Error(request);
  } });
  return mod.exports;
}

test("a delayed space selection cannot overwrite a newly signed-in account", async () => {
  const write = deferred();
  const store = loadStore({ setItemAsync: () => write.promise });
  await store.bindSpaceAccount("user-1");
  const pending = store.setSelectedSpace({ id: "org_a", kind: "organization", name: "A", role: "editor" });
  store.clearSpaceAccount();
  await store.bindSpaceAccount("user-2");
  write.resolve();
  await assert.rejects(pending, /account has changed/);
  assert.equal(store.getSpaceSnapshot().userId, "user-2");
  assert.equal(store.getSpaceSnapshot().space.id, "user-2");
});

test("an obsolete saved selection cannot restore an account after sign-out", async () => {
  const read = deferred();
  const store = loadStore({ getItemAsync: () => read.promise });
  const pending = store.bindSpaceAccount("user-1");
  store.clearSpaceAccount();
  read.resolve(JSON.stringify({ userId: "user-1", space: { id: "org_a", kind: "organization", name: "A", role: "owner" } }));
  await pending;
  assert.equal(store.getSpaceSnapshot().userId, null);
  assert.equal(store.getSpaceSnapshot().space, null);
});

test("personal clients omit scope headers and organization clients retain their explicit ID", async () => {
  const store = loadStore();
  await store.bindSpaceAccount("user-1");
  assert.equal(Object.keys(store.getSpaceHeaders()).length, 0);
  const personal = store.getSpaceSnapshot();
  await store.setSelectedSpace({ id: "org_a", kind: "organization", name: "A", role: "viewer" });
  assert.equal(store.getSpaceHeaders()["X-Liaoran-Space"], "org_a");
  assert.equal(Object.keys(store.getSpaceHeaders(personal)).length, 0);
  assert.equal(store.canWriteSpace(), false);
  assert.equal(store.canManageSpaceBilling(), false);
});
