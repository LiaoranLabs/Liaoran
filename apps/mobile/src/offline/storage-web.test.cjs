const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadStorageWeb(windowValue) {
  const source = readFileSync(resolve(mobileRoot, "src/offline/storage.web.ts"), "utf8");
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
      window: windowValue,
    },
    { filename: "storage.web.ts" },
  );
  return mod.exports.offlineStorage;
}

test("RN web storage propagates localStorage write failures", async () => {
  const offlineStorage = loadStorageWeb({
    localStorage: {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {},
    },
  });

  await assert.rejects(
    () => offlineStorage.setItem("liaoran-offline:device:v1:outbox", "[]"),
    /quota exceeded/,
  );
});

test("RN web storage rejects writes when localStorage is unavailable", async () => {
  const offlineStorage = loadStorageWeb(undefined);

  await assert.rejects(
    () => offlineStorage.setItem("liaoran-offline:device:v1:outbox", "[]"),
    /localStorage unavailable/,
  );
});
