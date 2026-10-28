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
      if (request === "../lib/locale-preference") {
        return { getStoredLocalePreference: async () => "zh-CN" };
      }
      if (request === "../api/request-gate") {
        const controller = new AbortController();
        return {
          pauseApiRequests: () => ({
            waitForDrain: async () => undefined,
            run: (run) => run(controller.signal),
            release: () => undefined,
          }),
        };
      }
      if (request === "./tokens") {
        return { tokens };
      }
      if (request === "./auth-transition") {
        return { cancelAuthTransitions: () => undefined };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "access-token.ts" });
  return mod.exports;
}

test("requestAccessTokenForSession posts the Better Auth session token", async () => {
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
      clear: async () => calls.push(["clear"]),
    },
  });
  const controller = new AbortController();

  const token = await auth.requestAccessTokenForSession(
    "better-session",
    controller.signal,
  );

  assert.equal(token, "access-jwt");
  assert.equal(calls[0][0], "https://liaoran.com/api/auth/access-token");
  assert.equal(calls[0][1].method, "POST");
  assert.equal(calls[0][1].credentials, "include");
  assert.equal(calls[0][1].headers.Authorization, "Bearer better-session");
  assert.equal(calls[0][1].headers["x-liaoran-locale"], "zh-CN");
  assert.equal(calls[0][1].signal, controller.signal);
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

test("confirmed session expiry clears credentials and notifies the auth gate", async () => {
  const events = [];
  const auth = loadAccessToken({
    fetch: async () => ({ ok: false, status: 401 }),
    tokens: {
      getSessionToken: async () => "expired-session",
      clear: async () => events.push("clear"),
    },
  });
  const unsubscribe = auth.subscribeSessionInvalidation(() => events.push("expired"));

  assert.equal(await auth.refreshAccessToken(), false);
  assert.deepEqual(events, ["clear", "expired"]);
  unsubscribe();
  assert.equal(await auth.refreshAccessToken(), false);
  assert.deepEqual(events, ["clear", "expired", "clear"]);
});

for (const status of [429, 500, 503]) {
  test(`refresh failure ${status} preserves login credentials`, async () => {
    const events = [];
    const auth = loadAccessToken({
      fetch: async () => ({ ok: false, status }),
      tokens: {
        getSessionToken: async () => "valid-session",
        clear: async () => events.push("clear"),
      },
    });
    auth.subscribeSessionInvalidation(() => events.push("expired"));

    await assert.rejects(auth.refreshAccessToken(), new RegExp(String(status)));
    assert.deepEqual(events, []);
  });
}

test("an invalid refresh response preserves credentials for a later retry", async () => {
  const events = [];
  const auth = loadAccessToken({
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    tokens: {
      getSessionToken: async () => "valid-session",
      clear: async () => events.push("clear"),
    },
  });

  await assert.rejects(auth.refreshAccessToken(), /Invalid access token response/);
  assert.deepEqual(events, []);
});

test("a cancelled refresh cannot clear credentials even if fetch returns 401", async () => {
  const controller = new AbortController();
  const events = [];
  const auth = loadAccessToken({
    fetch: async () => {
      controller.abort(new Error("app authentication changed"));
      return { ok: false, status: 401 };
    },
    tokens: {
      getSessionToken: async () => "valid-session",
      clear: async () => events.push("clear"),
    },
  });

  await assert.rejects(auth.refreshAccessToken(controller.signal), /app authentication changed/);
  assert.deepEqual(events, []);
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

test("signOutSession clears browser cookies before revoking the stored session", async () => {
  const calls = [];
  const auth = loadAccessToken({
    fetch: async (...args) => {
      calls.push(args);
      return {
        ok: true,
        json: async () => ({ status: true }),
      };
    },
    tokens: {
      getSessionToken: async () => "better-session",
      clear: async () => calls.push(["tokens.clear"]),
    },
  });

  await auth.signOutSession();

  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], ["tokens.clear"]);
  assert.equal(calls[1][0], "https://liaoran.com/api/auth/sign-out");
  assert.equal(calls[1][1].method, "POST");
  assert.equal(calls[1][1].credentials, "include");
  assert.equal(calls[1][1].headers.Authorization, undefined);
  assert.equal(calls[1][1].headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[1][1].body), {});
  assert.equal(calls[2][0], "https://liaoran.com/api/auth/revoke-session");
  assert.equal(calls[2][1].method, "POST");
  assert.equal(calls[2][1].credentials, "include");
  assert.equal(calls[2][1].headers.Authorization, "Bearer better-session");
  assert.equal(calls[2][1].headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[2][1].body), {
    token: "better-session",
  });
});

test("pending refresh does not write a token after sign-out starts", async () => {
  const calls = [];
  let releaseRefresh;
  const refreshGate = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const auth = loadAccessToken({
    fetch: async (...args) => {
      calls.push(["fetch", args[0]]);
      if (args[0] === "https://liaoran.com/api/auth/access-token") {
        await refreshGate;
        return {
          ok: true,
          json: async () => ({ token: "fresh-after-signout" }),
        };
      }
      return {
        ok: true,
        json: async () => ({ status: true }),
      };
    },
    tokens: {
      getSessionToken: async () => "better-session",
      setAccessToken: async (token) => calls.push(["access.set", token]),
      clear: async () => calls.push(["tokens.clear"]),
    },
  });

  const refresh = auth.refreshAccessToken();
  await Promise.resolve();
  await Promise.resolve();
  await auth.signOutSession();
  releaseRefresh();

  assert.equal(await refresh, false);
  assert.deepEqual(
    calls.filter(([type]) => type === "access.set"),
    [],
  );
});

test("refreshAccessToken does not restore a cookie-backed token while sign-out is in progress", async () => {
  const calls = [];
  let cleared = false;
  let releaseSignOut;
  const signOutGate = new Promise((resolve) => {
    releaseSignOut = resolve;
  });
  const auth = loadAccessToken({
    fetch: async (...args) => {
      calls.push(["fetch", args[0]]);
      if (args[0] === "https://liaoran.com/api/auth/sign-out") {
        await signOutGate;
        return {
          ok: true,
          json: async () => ({ success: true }),
        };
      }
      if (args[0] === "https://liaoran.com/api/auth/access-token") {
        return {
          ok: true,
          json: async () => ({ token: "stale-cookie-access-token" }),
        };
      }
      return {
        ok: true,
        json: async () => ({ status: true }),
      };
    },
    tokens: {
      getSessionToken: async () => (cleared ? null : "better-session"),
      setAccessToken: async (token) => calls.push(["access.set", token]),
      clear: async () => {
        cleared = true;
        calls.push(["tokens.clear"]);
      },
    },
  });

  const signOut = auth.signOutSession();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(await auth.refreshAccessToken(), false);
  assert.equal(
    calls.some(
      ([type, url]) =>
        type === "fetch" && url === "https://liaoran.com/api/auth/access-token",
    ),
    false,
  );
  assert.deepEqual(
    calls.filter(([type]) => type === "access.set"),
    [],
  );

  releaseSignOut();
  await signOut;
});
