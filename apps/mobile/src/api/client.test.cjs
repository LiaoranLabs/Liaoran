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

function createTestHttpClient(config) {
  const get = async (path) => {
    const initial = {
      method: "GET",
      headers: { "Content-Type": "application/json" },
    };
    const init = config.requestInterceptor
      ? await config.requestInterceptor(initial)
      : initial;
    let response = await config.fetchImpl(`${config.baseUrl}${path}`, init);
    if (response.status === 401 && config.on401) {
      if ((await config.on401()) === true) {
        response = await config.fetchImpl(`${config.baseUrl}${path}`, init);
      }
    }
    if (response.ok === false) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };
  return {
    get,
    getText: async (path) => String(await get(path)),
    post: get,
    patch: get,
    put: get,
    delete: get,
  };
}

function loadClient({
  getAccessToken,
  fetch,
  refreshAccessToken = async () => false,
}) {
  const gate = loadRequestGate();
  const mod = { exports: {} };
  const sandbox = {
    AbortController,
    Intl,
    fetch,
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "@liaoran/shared/http") {
        return { createHttpClient: createTestHttpClient };
      }
      if (request === "@liaoran/shared/locales") {
        return {
          getPreferredLocale: () => "en",
          isLocale: (locale) => locale === "en",
        };
      }
      if (request === "../auth/access-token") {
        return { refreshAccessToken };
      }
      if (request === "../auth/tokens") {
        return { tokens: { getAccessToken } };
      }
      if (request === "../lib/env") {
        return { CLOUD_URL: "https://liaoran.test" };
      }
      if (request === "../lib/secure-storage") {
        return { getItemAsync: async () => "en" };
      }
      if (request === "./request-gate") return gate;
      return require(request);
    },
  };
  vm.runInNewContext(
    transpile(resolve(mobileRoot, "src/api/client.ts")),
    sandbox,
    { filename: "client.ts" },
  );
  return mod.exports;
}

test("auth pause drains a request delayed inside the token interceptor before switching owners", async () => {
  const tokenReadStarted = deferred();
  const releaseTokenRead = deferred();
  const networkCalls = [];
  let storedToken = "token-A";
  const client = loadClient({
    getAccessToken: async () => {
      tokenReadStarted.resolve();
      await releaseTokenRead.promise;
      return storedToken;
    },
    fetch: async (url, init) => {
      if (init.signal.aborted) throw init.signal.reason;
      networkCalls.push({ url, authorization: init.headers.Authorization });
      return { json: async () => ({ ok: true }) };
    },
  });

  const oldRequest = client.api.get("/sync/pull");
  await tokenReadStarted.promise;
  const pause = client.pauseApiRequests();
  let drained = false;
  const draining = pause.waitForDrain().then(() => {
    drained = true;
  });
  await Promise.resolve();
  assert.equal(drained, false);

  // The transition cannot publish B until the old interceptor has returned.
  releaseTokenRead.resolve();
  await assert.rejects(oldRequest, /authentication transition/);
  await draining;
  storedToken = "token-B";

  assert.equal(drained, true);
  assert.deepEqual(networkCalls, []);
  pause.release();
});

test("auth-transition verification never refreshes through a residual session", async () => {
  let refreshCalls = 0;
  const client = loadClient({
    getAccessToken: async () => "token-B",
    refreshAccessToken: async () => {
      refreshCalls += 1;
      return true;
    },
    fetch: async () => ({
      ok: false,
      status: 401,
      json: async () => ({}),
    }),
  });
  const pause = client.pauseApiRequests();

  await assert.rejects(
    client.apiForAuthTransition(pause).get("/users/me"),
    /HTTP 401/,
  );

  assert.equal(refreshCalls, 0);
  pause.release();
});
