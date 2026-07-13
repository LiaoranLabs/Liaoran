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
  getMe = async () => ({ id: meId }),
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
              return getMe();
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
          bindOfflineUser: async (userId) =>
            calls.push(`offline.bind:${userId}`),
          clearOfflineState: async () => calls.push("offline.clear"),
        };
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

test("applySession delegates initial reconciliation to the bound offline runtime", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-1"));
  assert.ok(!calls.includes("local.refresh"));
});

test("applySession binds the account-specific replica when a different user signs in", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    meId: "user-B",
    storedUserId: "user-A",
  });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-B"));
  assert.ok(!calls.includes("offline.clear"), "other account replica is preserved");
  assert.ok(calls.includes("store.set:liaoran-offline-last-user=user-B"));
  assert.ok(!calls.includes("local.refresh"));
});

test("applySession rebinds the same account without clearing its offline state", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    meId: "user-A",
    storedUserId: "user-A",
  });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-A"));
  assert.ok(!calls.includes("offline.clear"), "queued offline work survives");
});

test("applySession records the first user without purging", async () => {
  const calls = [];
  const { applySession } = loadSession({ calls, meId: "user-A" });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-A"));
  assert.ok(!calls.includes("offline.clear"));
  assert.ok(calls.includes("store.set:liaoran-offline-last-user=user-A"));
});

test("applySession binds the last account replica during an offline restart", async () => {
  const calls = [];
  const { applySession } = loadSession({
    calls,
    storedUserId: "user-A",
    getMe: async () => {
      throw new Error("offline");
    },
  });

  await applySession("session-token");

  assert.ok(calls.includes("offline.bind:user-A"));
  assert.ok(!calls.some((call) => call.includes("anonymous")));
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
