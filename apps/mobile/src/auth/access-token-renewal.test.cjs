const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

globalThis.window = new EventTarget();
const { QueryClient, QueryObserver, focusManager } = require("@tanstack/react-query");

function token(expiresAt = Date.now() + 600_000) {
  const claims = Buffer.from(JSON.stringify({ exp: expiresAt / 1000 })).toString("base64url");
  return `header.${claims}.signature`;
}

async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_792_663_200_000 });
  focusManager.setFocused(true);
  const state = {
    token: token(options.expiresAt),
    calls: 0,
    failure: null,
    ...options,
  };
  const source = readFileSync(resolve(__dirname, "use-access-token-renewal.ts"), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(output, {
    module: mod,
    exports: mod.exports,
    Date,
    require: (path) => {
      if (path === "react-native") return {};
      if (path === "./jwt") return require("./jwt.ts");
      if (path === "./tokens") return { tokens: { getAccessToken: async () => state.token } };
      if (path === "../api/request-gate") {
        return { runApiRequestWithSignal: (run, signal) => run(signal) };
      }
      if (path === "./access-token") {
        return {
          refreshAccessToken: async (signal) => {
            state.calls++;
            if (state.refresh) return state.refresh(signal);
            if (state.failure) {
              const error = state.failure;
              state.failure = null;
              throw error;
            }
            state.token = token();
            return true;
          },
        };
      }
      return require(path);
    },
  }, { filename: "use-access-token-renewal.ts" });

  const client = new QueryClient();
  client.mount();
  const observer = new QueryObserver(client, mod.exports.accessTokenRenewalQuery);
  const unsubscribe = observer.subscribe(() => undefined);
  t.after(() => {
    unsubscribe();
    client.clear();
    client.unmount();
  });
  return { state, observer, unsubscribe };
}

test("mobile renews its access token thirty seconds before expiry", async (t) => {
  const { state, observer } = setup(t);
  await flush();
  const previous = state.token;

  t.mock.timers.tick(569_999);
  await flush();
  assert.equal(state.calls, 0);
  t.mock.timers.tick(1);
  await flush();

  assert.equal(state.calls, 1);
  assert.notEqual(state.token, previous);
  assert.equal(observer.getCurrentResult().data, state.token);
});

test("returning from hours in the background silently renews the token", async (t) => {
  const { state } = setup(t);
  await flush();
  focusManager.setFocused(false);
  t.mock.timers.tick(2 * 60 * 60 * 1000);
  await flush();
  assert.equal(state.calls, 0);

  focusManager.setFocused(true);
  await flush();
  assert.equal(state.calls, 1);
});

test("a temporary renewal failure retries without discarding the stored token", async (t) => {
  const { state, observer } = setup(t, { failure: new Error("server unavailable") });
  await flush();
  const previous = state.token;
  t.mock.timers.tick(570_000);
  await flush();
  assert.equal(state.calls, 1);
  assert.equal(state.token, previous);
  assert.equal(observer.getCurrentResult().status, "error");

  t.mock.timers.tick(30_000);
  await flush();
  assert.equal(state.calls, 2);
  assert.equal(observer.getCurrentResult().status, "success");
});

test("renewal reuses a token already refreshed by an API request", async (t) => {
  const { state, observer } = setup(t);
  await flush();
  t.mock.timers.tick(480_000);
  state.token = token();
  t.mock.timers.tick(90_000);
  await flush();

  assert.equal(state.calls, 0);
  assert.equal(observer.getCurrentResult().data, state.token);
});

test("stopping renewal cancels an in-flight refresh", async (t) => {
  let refreshSignal;
  const { state, unsubscribe } = setup(t, {
    expiresAt: 1,
    refresh: (signal) => new Promise((_resolve, reject) => {
      refreshSignal = signal;
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  });
  await flush();
  assert.equal(state.calls, 1);

  unsubscribe();
  assert.equal(refreshSignal.aborted, true);
  await flush();
});
