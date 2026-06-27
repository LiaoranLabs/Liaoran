const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadAccessToken({ fetch, tokens } = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/access-token.ts"),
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
    fetch,
    require: (request) => {
      if (request === "../lib/env") {
        return { CLOUD_URL: "https://liaoran.com" };
      }
      if (request === "./tokens") {
        return { tokens };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "access-token.ts" });
  return mod.exports;
}

test("exchangeSessionForAccessToken posts the Better Auth session token", async () => {
  const calls = [];
  const auth = loadAccessToken({
    fetch: async (...args) => {
      calls.push(args);
      return {
        ok: true,
        json: async () => ({ token: "access-jwt", expiresAt: 123 }),
      };
    },
    tokens: {
      setSessionToken: async (token) => calls.push(["session.set", token]),
      clear: async () => calls.push(["clear"]),
    },
  });

  const token = await auth.exchangeSessionForAccessToken("better-session");

  assert.equal(token, "access-jwt");
  assert.deepEqual(calls[0], ["session.set", "better-session"]);
  assert.equal(calls[1][0], "https://liaoran.com/api/auth/access-token");
  assert.equal(calls[1][1].method, "POST");
  assert.equal(calls[1][1].credentials, "include");
  assert.equal(calls[1][1].headers.Authorization, "Bearer better-session");
});

test("refreshAccessToken stores the refreshed access JWT", async () => {
  const calls = [];
  const auth = loadAccessToken({
    fetch: async () => ({
      ok: true,
      json: async () => ({ token: "fresh-access-jwt" }),
    }),
    tokens: {
      getSessionToken: async () => "better-session",
      setAccessToken: async (token) => calls.push(["access.set", token]),
      clear: async () => calls.push(["clear"]),
    },
  });

  assert.equal(await auth.refreshAccessToken(), true);
  assert.deepEqual(calls, [["access.set", "fresh-access-jwt"]]);
});

test("refreshAccessToken shares one in-flight exchange across concurrent callers", async () => {
  const calls = [];
  let releaseFetch;
  const fetchGate = new Promise((resolve) => {
    releaseFetch = resolve;
  });
  const auth = loadAccessToken({
    fetch: async (...args) => {
      calls.push(["fetch", args[0]]);
      await fetchGate;
      return {
        ok: true,
        json: async () => ({ token: "fresh-access-jwt" }),
      };
    },
    tokens: {
      getSessionToken: async () => {
        calls.push(["session.get"]);
        return "better-session";
      },
      setAccessToken: async (token) => calls.push(["access.set", token]),
      clear: async () => calls.push(["clear"]),
    },
  });

  const pending = [
    auth.refreshAccessToken(),
    auth.refreshAccessToken(),
    auth.refreshAccessToken(),
  ];
  await Promise.resolve();
  await Promise.resolve();
  releaseFetch();

  assert.deepEqual(await Promise.all(pending), [true, true, true]);
  assert.equal(calls.filter(([type]) => type === "fetch").length, 1);
  assert.equal(calls.filter(([type]) => type === "access.set").length, 1);

  assert.equal(await auth.refreshAccessToken(), true);
  assert.equal(calls.filter(([type]) => type === "fetch").length, 2);
  assert.equal(calls.filter(([type]) => type === "access.set").length, 2);
});
