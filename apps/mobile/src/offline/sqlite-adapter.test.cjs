const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadSqliteAdapter(database, options = {}) {
  const platform = options.platform ?? "ios";
  const sqliteModule = {
    openDatabaseAsync: async () => database,
    deleteDatabaseAsync: async () => undefined,
    ...options.sqliteModule,
  };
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
      ...(options.globals ?? {}),
      console: {
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      module: mod,
      exports: mod.exports,
      require: (request) => {
        if (request === "expo-sqlite") {
          return sqliteModule;
        }
        if (request === "react-native") {
          return { Platform: { OS: platform } };
        }
        return require(request);
      },
    },
    { filename: "sqlite-adapter.ts" },
  );
  return mod.exports;
}

function fakeLocalStorage(initial = {}) {
  const entries = new Map(Object.entries(initial));
  return {
    getItem: (key) => (entries.has(key) ? entries.get(key) : null),
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: (key) => entries.delete(key),
  };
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

test("web opens keep journals and temp trees out of the OPFS pool", async () => {
  const executed = [];
  const database = {
    execAsync: async (sql) => executed.push(sql),
  };
  const { createExpoSqliteAdapter } = loadSqliteAdapter(database, {
    platform: "web",
  });
  const adapter = createExpoSqliteAdapter({ databaseName: "test.sqlite3" });

  await adapter.open();

  assert.match(executed[0] ?? "", /journal_mode = MEMORY/);
  assert.match(executed[0] ?? "", /temp_store = MEMORY/);
});

test("web falls back to an in-memory database when the OPFS open fails", async () => {
  const opened = [];
  const memoryDatabase = { execAsync: async () => undefined };
  const { createExpoSqliteAdapter } = loadSqliteAdapter(
    {},
    {
      platform: "web",
      sqliteModule: {
        openDatabaseAsync: async (name) => {
          opened.push(name);
          if (name !== ":memory:") throw new Error("Error: sqlite3_open_v2");
          return memoryDatabase;
        },
      },
    },
  );
  const adapter = createExpoSqliteAdapter({ databaseName: "test.sqlite3" });

  await adapter.open();

  assert.deepEqual(opened, ["test.sqlite3", ":memory:"]);
});

test("native opens do not fall back to an in-memory database", async () => {
  const { createExpoSqliteAdapter } = loadSqliteAdapter(
    {},
    {
      platform: "ios",
      sqliteModule: {
        openDatabaseAsync: async () => {
          throw new Error("disk I/O error");
        },
      },
    },
  );
  const adapter = createExpoSqliteAdapter({ databaseName: "test.sqlite3" });

  await assert.rejects(() => adapter.open(), /disk I\/O error/);
});

test("native opens do not touch the journal mode", async () => {
  const executed = [];
  const database = {
    execAsync: async (sql) => executed.push(sql),
  };
  const { createExpoSqliteAdapter } = loadSqliteAdapter(database, {
    platform: "ios",
  });
  const adapter = createExpoSqliteAdapter({ databaseName: "test.sqlite3" });

  await adapter.open();

  assert.deepEqual(executed, []);
});

test("retainOnlyReplicaDatabase deletes every registered stale replica on web", async () => {
  const deleted = [];
  const storage = fakeLocalStorage({
    "liaoran-replica-db-registry": JSON.stringify([
      "liaoran-local-db-old-user-v1.sqlite3",
      "liaoran-local-db-current-v1.sqlite3",
      "liaoran-local-db-older-version-v0.sqlite3",
    ]),
  });
  const { retainOnlyReplicaDatabase } = loadSqliteAdapter(
    {},
    {
      platform: "web",
      globals: { localStorage: storage },
      sqliteModule: {
        deleteDatabaseAsync: async (name) => deleted.push(name),
      },
    },
  );

  await retainOnlyReplicaDatabase("liaoran-local-db-current-v1.sqlite3");

  assert.deepEqual(deleted, [
    "liaoran-local-db-old-user-v1.sqlite3",
    "liaoran-local-db-older-version-v0.sqlite3",
  ]);
  assert.equal(
    storage.getItem("liaoran-replica-db-registry"),
    JSON.stringify(["liaoran-local-db-current-v1.sqlite3"]),
  );
});

test("retainOnlyReplicaDatabase is a no-op on native platforms", async () => {
  const deleted = [];
  const storage = fakeLocalStorage({
    "liaoran-replica-db-registry": JSON.stringify(["stale.sqlite3"]),
  });
  const { retainOnlyReplicaDatabase } = loadSqliteAdapter(
    {},
    {
      platform: "android",
      globals: { localStorage: storage },
      sqliteModule: {
        deleteDatabaseAsync: async (name) => deleted.push(name),
      },
    },
  );

  await retainOnlyReplicaDatabase("liaoran-local-db-current-v1.sqlite3");

  assert.deepEqual(deleted, []);
});

test("web space switches preserve the personal and organization replicas for the same account", async () => {
  const names = [
    "liaoran-local-db-user-1-v1.sqlite3",
    "liaoran-local-db-user-1-space-org_a-v1.sqlite3",
    "liaoran-local-db-user-2-space-org_b-v1.sqlite3",
  ];
  const deleted = [];
  const storage = fakeLocalStorage({ "liaoran-replica-db-registry": JSON.stringify(names) });
  const { retainOnlyReplicaDatabase } = loadSqliteAdapter({}, {
    platform: "web",
    globals: { localStorage: storage },
    sqliteModule: { deleteDatabaseAsync: async (name) => deleted.push(name) },
  });
  const current = "liaoran-local-db-user-1-space-org_c-v1.sqlite3";
  await retainOnlyReplicaDatabase(current, "liaoran-local-db-user-1-");
  assert.deepEqual(deleted, [names[2]]);
  assert.deepEqual(JSON.parse(storage.getItem("liaoran-replica-db-registry")), [...names.slice(0, 2), current]);
});
