const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadSession({
  calls = [],
  meId = "user-1",
  refreshLocalData = async () => calls.push("local.refresh"),
  storedUserId = null,
  exchangeSessionForAccessToken = async (token) => {
    calls.push(`exchange:${token}`);
    return "access-token";
  },
} = {}) {
  const source = readFileSync(resolve(mobileRoot, "src/auth/session.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const secureStore = new Map(
    storedUserId === null ? [] : [["liaoran-offline-last-user", storedUserId]],
  );
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "../api/client") {
        return {
          api: {
            get: async (path) => {
              calls.push(`api.get:${path}`);
              return { id: meId };
            },
          },
        };
      }
      if (request === "../lib/secure-storage") {
        return {
          getItemAsync: async (key) => secureStore.get(key) ?? null,
          setItemAsync: async (key, value) => {
            secureStore.set(key, value);
            calls.push(`store.set:${key}=${value}`);
          },
          deleteItemAsync: async (key) => {
            secureStore.delete(key);
            calls.push(`store.delete:${key}`);
          },
        };
      }
      if (request === "../offline/runtime") {
        return {
          clearOfflineState: async () => calls.push("offline.clear"),
        };
      }
      if (request === "@liaoran/shared") {
        return {
          refreshLocalData,
        };
      }
      if (request === "../lib/local-first") {
        return { localFirstClient: {} };
      }
      if (request === "../lib/push-token-registration") {
        return {
          registerRemotePushToken: async () => calls.push("push.register"),
        };
      }
      if (request === "./tokens") {
        return {
          tokens: {
            setAccessToken: async (token) => calls.push(`access.set:${token}`),
            clear: async () => calls.push("tokens.clear"),
          },
        };
      }
      if (request === "./access-token") {
        return { exchangeSessionForAccessToken };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "session.ts" });
  return mod.exports;
}

test("applySession stores an access JWT exchanged from the Better Auth session", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls });

  await applySession("session-token");

  assert.equal(calls[0], "exchange:session-token");
  assert.equal(calls[1], "access.set:access-token");
});

test("applySession registers remote push after storing the access JWT", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls });

  await applySession("session-token");

  assert.equal(calls[1], "access.set:access-token");
  assert.ok(calls.includes("push.register"));
  assert.ok(
    calls.indexOf("push.register") > calls.indexOf("access.set:access-token"),
  );
});

test("applySession refreshes local sync data after storing the access JWT", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls });

  await applySession("session-token");

  const accessTokenIndex = calls.indexOf("access.set:access-token");
  const refreshIndex = calls.indexOf("local.refresh");
  assert.ok(accessTokenIndex < refreshIndex);
});

test("applySession does not wait for local sync refresh before resolving", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    refreshLocalData: () => {
      calls.push("local.refresh");
      return new Promise(() => undefined);
    },
  });

  const result = await Promise.race([
    applySession("session-token").then(() => "resolved"),
    new Promise((resolve) => setImmediate(() => resolve("pending"))),
  ]);

  assert.equal(result, "resolved");
  assert.deepEqual(calls.slice(0, 3), [
    "exchange:session-token",
    "access.set:access-token",
    "push.register",
  ]);
  assert.ok(calls.includes("local.refresh"));
});

test("applySession purges device offline state when a different user signs in", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    meId: "user-B",
    storedUserId: "user-A",
  });

  await applySession("session-token");

  assert.ok(calls.includes("offline.clear"), "offline state purged");
  assert.ok(calls.includes("store.set:liaoran-offline-last-user=user-B"));
  // Purge must land before the authenticated refresh repopulates local data.
  assert.ok(
    calls.indexOf("offline.clear") <
      calls.indexOf("local.refresh"),
  );
});

test("applySession keeps offline state when the same user re-authenticates", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    meId: "user-A",
    storedUserId: "user-A",
  });

  await applySession("session-token");

  assert.ok(!calls.includes("offline.clear"), "queued offline work survives");
});

test("applySession records the first user without purging", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls, meId: "user-A" });

  await applySession("session-token");

  assert.ok(!calls.includes("offline.clear"));
  assert.ok(calls.includes("store.set:liaoran-offline-last-user=user-A"));
});

test("clearLocalSessionData clears auth tokens, offline owner marker, and offline data", async () => {
  const calls = [];
  const { clearLocalSessionData } = loadSession({
    calls,
    storedUserId: "user-A",
  });

  await clearLocalSessionData();

  assert.ok(calls.includes("tokens.clear"));
  assert.ok(calls.includes("store.delete:liaoran-offline-last-user"));
  assert.ok(calls.includes("offline.clear"));
});
