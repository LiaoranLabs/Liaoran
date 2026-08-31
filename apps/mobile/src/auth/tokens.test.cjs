const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

function loadTokens(secureStore) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/tokens.ts"),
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
      module: mod,
      exports: mod.exports,
      require: (request) => {
        if (request === "../lib/secure-storage") return secureStore;
        return require(request);
      },
    },
    { filename: "tokens.ts" },
  );
  return mod.exports.tokens;
}

test("a delayed old token write cannot overwrite a newer token", async () => {
  const oldWriteStarted = deferred();
  const releaseOldWrite = deferred();
  const stored = new Map();
  const writes = [];
  const tokens = loadTokens({
    setItemAsync: async (key, value) => {
      writes.push([key, value]);
      if (value === "old-access-token") {
        oldWriteStarted.resolve();
        await releaseOldWrite.promise;
      }
      stored.set(key, value);
    },
    getItemAsync: async (key) => stored.get(key) ?? null,
    deleteItemAsync: async (key) => stored.delete(key),
  });

  const oldWrite = tokens.setAccessToken("old-access-token");
  await oldWriteStarted.promise;
  const newWrite = tokens.setAccessToken("new-access-token");
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(writes, [["accessToken", "old-access-token"]]);

  releaseOldWrite.resolve();
  await Promise.all([oldWrite, newWrite]);

  assert.deepEqual(writes, [
    ["accessToken", "old-access-token"],
    ["accessToken", "new-access-token"],
  ]);
  assert.equal(stored.get("accessToken"), "new-access-token");
});

test("logout clear waits for a delayed old token write", async () => {
  const oldWriteStarted = deferred();
  const releaseOldWrite = deferred();
  const stored = new Map([["sessionToken", "current-session-token"]]);
  const calls = [];
  const tokens = loadTokens({
    setItemAsync: async (key, value) => {
      calls.push(["set", key, value]);
      oldWriteStarted.resolve();
      await releaseOldWrite.promise;
      stored.set(key, value);
    },
    getItemAsync: async (key) => stored.get(key) ?? null,
    deleteItemAsync: async (key) => {
      calls.push(["delete", key]);
      stored.delete(key);
    },
  });

  const oldWrite = tokens.setAccessToken("old-access-token");
  await oldWriteStarted.promise;
  const clear = tokens.clear();
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(calls, [["set", "accessToken", "old-access-token"]]);

  releaseOldWrite.resolve();
  await Promise.all([oldWrite, clear]);

  assert.equal(stored.has("accessToken"), false);
  assert.equal(stored.has("sessionToken"), false);
  assert.deepEqual(calls, [
    ["set", "accessToken", "old-access-token"],
    ["delete", "accessToken"],
    ["delete", "sessionToken"],
  ]);
});
