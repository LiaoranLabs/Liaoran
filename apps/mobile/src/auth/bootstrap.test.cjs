const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadBootstrap({
  platform = "web",
  accessToken = null,
  fetchCookieAccessToken = async () => null,
  applyAccessToken = async () => {},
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
      if (request === "./oauth") return { fetchCookieAccessToken };
      if (request === "./session") return { applyAccessToken };
      if (request === "./tokens") {
        return { tokens: { getAccessToken: async () => accessToken } };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "bootstrap.ts" });
  return mod.exports;
}

test("initial access token uses the locally stored token first", async () => {
  const fetchCalls = [];
  const applyCalls = [];
  const { resolveInitialAccessToken } = loadBootstrap({
    accessToken: "stored-token",
    fetchCookieAccessToken: async () => {
      fetchCalls.push(true);
      return "cookie-access-token";
    },
    applyAccessToken: async (token) => applyCalls.push(token),
  });

  assert.equal(await resolveInitialAccessToken(), "stored-token");
  assert.deepEqual(fetchCalls, []);
  assert.deepEqual(applyCalls, []);
});

test("RNW startup restores an access JWT from an existing cookie session", async () => {
  const applyCalls = [];
  const { resolveInitialAccessToken } = loadBootstrap({
    fetchCookieAccessToken: async () => "cookie-access-token",
    applyAccessToken: async (token) => applyCalls.push(token),
  });

  assert.equal(await resolveInitialAccessToken(), "cookie-access-token");
  assert.deepEqual(applyCalls, ["cookie-access-token"]);
});

test("native startup does not exchange browser cookies", async () => {
  const fetchCalls = [];
  const { resolveInitialAccessToken } = loadBootstrap({
    platform: "ios",
    fetchCookieAccessToken: async () => {
      fetchCalls.push(true);
      return "cookie-access-token";
    },
  });

  assert.equal(await resolveInitialAccessToken(), null);
  assert.deepEqual(fetchCalls, []);
});

test("root layout bootstraps cookie sessions for direct RNW routes", () => {
  const source = readFileSync(resolve(mobileRoot, "app/_layout.tsx"), "utf8");

  assert.match(source, /function AuthRouteGate/);
  assert.match(source, /resolveInitialAccessToken\(\)/);
});
