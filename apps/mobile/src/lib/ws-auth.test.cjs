const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function deferred() {
  let resolvePromise;
  const promise = new Promise((resolvePromiseValue) => {
    resolvePromise = resolvePromiseValue;
  });
  return { promise, resolve: resolvePromise };
}

function transpile(path) {
  return ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadRequestGate() {
  const mod = { exports: {} };
  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/api/request-gate.ts")),
    {
      AbortController,
      module: mod,
      exports: mod.exports,
      require,
    },
    { filename: "request-gate.ts" },
  );
  return mod.exports;
}

function loadWsAuth({ gate, refreshAccessToken }) {
  const mod = { exports: {} };
  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/lib/ws-auth.ts")),
    {
      atob: (value) => Buffer.from(value, "base64").toString("binary"),
      module: mod,
      exports: mod.exports,
      require: (request) => {
        if (request === "../auth/jwt") return require("../auth/jwt.ts");
        if (request === "../auth/access-token") return { refreshAccessToken };
        if (request === "../api/request-gate") return gate;
        if (request === "../auth/tokens") {
          return {
            tokens: {
              getAccessToken: async () => null,
              getSessionToken: async () => "session-A",
            },
          };
        }
        return require(request);
      },
    },
    { filename: "ws-auth.ts" },
  );
  return mod.exports;
}

test("WebSocket refresh is aborted and drained by an auth transition", async () => {
  const gate = loadRequestGate();
  const refreshStarted = deferred();
  let refreshSignal;
  const wsAuth = loadWsAuth({
    gate,
    refreshAccessToken: (signal) =>
      new Promise((_resolve, reject) => {
        refreshSignal = signal;
        refreshStarted.resolve();
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  });

  const resolving = wsAuth.resolveWsAuthDecision();
  await refreshStarted.promise;
  const pause = gate.pauseApiRequests();

  assert.equal(refreshSignal.aborted, true);
  assert.equal((await resolving).type, "retry");
  await pause.waitForDrain();
  pause.release();
});

test("WebSocket refresh cannot start while an auth transition is paused", async () => {
  const gate = loadRequestGate();
  let refreshCalls = 0;
  const wsAuth = loadWsAuth({
    gate,
    refreshAccessToken: async () => {
      refreshCalls += 1;
      return true;
    },
  });
  const pause = gate.pauseApiRequests();

  assert.equal((await wsAuth.resolveWsAuthDecision()).type, "retry");
  assert.equal(refreshCalls, 0);
  pause.release();
});
