const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadBootstrap({
  platform = "web",
  bearer = null,
  fetchCallbackSession = async () => null,
  applySession = async () => {},
} = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/bootstrap.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "react-native") return { Platform: { OS: platform } };
      if (request === "./oauth") return { fetchCallbackSession };
      if (request === "./session") return { applySession };
      if (request === "./tokens") {
        return { tokens: { getBearer: async () => bearer } };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "bootstrap.ts" });
  return mod.exports;
}

test("initial bearer uses the locally stored token first", async () => {
  const fetchCalls = [];
  const applyCalls = [];
  const { resolveInitialBearer } = loadBootstrap({
    bearer: "stored-token",
    fetchCallbackSession: async () => {
      fetchCalls.push(true);
      return { token: "cookie-token", userId: "user-1" };
    },
    applySession: async (token) => applyCalls.push(token),
  });

  assert.equal(await resolveInitialBearer(), "stored-token");
  assert.deepEqual(fetchCalls, []);
  assert.deepEqual(applyCalls, []);
});

test("RNW startup restores a bearer from an existing cookie session", async () => {
  const applyCalls = [];
  const { resolveInitialBearer } = loadBootstrap({
    fetchCallbackSession: async () => ({
      token: "cookie-token",
      userId: "user-1",
    }),
    applySession: async (token) => applyCalls.push(token),
  });

  assert.equal(await resolveInitialBearer(), "cookie-token");
  assert.deepEqual(applyCalls, ["cookie-token"]);
});

test("native startup does not exchange browser cookies", async () => {
  const fetchCalls = [];
  const { resolveInitialBearer } = loadBootstrap({
    platform: "ios",
    fetchCallbackSession: async () => {
      fetchCalls.push(true);
      return { token: "cookie-token", userId: "user-1" };
    },
  });

  assert.equal(await resolveInitialBearer(), null);
  assert.deepEqual(fetchCalls, []);
});

test("root layout bootstraps cookie sessions for direct RNW routes", () => {
  const source = readFileSync(resolve(mobileRoot, "app/_layout.tsx"), "utf8");

  assert.match(source, /function AuthBootstrapBridge/);
  assert.match(source, /resolveInitialBearer\(\)/);
});
