const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadSqliteAdapter(database) {
  const source = readFileSync(
    resolve(mobileRoot, "src/offline/sqlite-adapter.ts"),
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
        if (request === "expo-sqlite") {
          return { openDatabaseAsync: async () => database };
        }
        return require(request);
      },
    },
    { filename: "sqlite-adapter.ts" },
  );
  return mod.exports;
}

test("transaction returns the callback result that Expo SQLite discards", async () => {
  let transactionCount = 0;
  const database = {
    withTransactionAsync: async (run) => {
      transactionCount += 1;
      await run();
    },
  };
  const { createExpoSqliteAdapter } = loadSqliteAdapter(database);
  const adapter = createExpoSqliteAdapter({ databaseName: "test.sqlite3" });

  const result = await adapter.transaction(async () => "applied");

  assert.equal(result, "applied");
  assert.equal(transactionCount, 1);
});
