const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function createMemoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function loadOauth({
  platform = "ios",
  authResult = { type: "cancel" },
  applySession = async () => {},
  openAuthSessionAsync,
  fetch,
  window,
} = {}) {
  const source = readFileSync(resolve(mobileRoot, "src/auth/oauth.ts"), "utf8");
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
    URL,
    fetch,
    window,
    require: (request) => {
      if (request === "expo-web-browser") {
        return {
          openAuthSessionAsync:
            openAuthSessionAsync ?? (async () => authResult),
        };
      }
      if (request === "react-native") return { Platform: { OS: platform } };
      if (request === "../lib/env") return { CLOUD_URL: "https://liaoran.com" };
      if (request === "./session") return { applySession };
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "oauth.ts" });
  return mod.exports;
}

test("OAuth redirect URL stays custom-scheme on native", () => {
  const { getOAuthRedirectUrl } = loadOauth({ platform: "ios" });

  assert.equal(getOAuthRedirectUrl("ios"), "liaoran://auth/callback");
});

test("native OAuth redirect does not read window.location", () => {
  const { getOAuthRedirectUrl } = loadOauth({
    platform: "ios",
    window: {},
  });

  assert.equal(getOAuthRedirectUrl(), "liaoran://auth/callback");
});

test("OAuth redirect URL uses same-origin callback on RNW", () => {
  const { getOAuthRedirectUrl } = loadOauth({ platform: "web" });

  assert.equal(
    getOAuthRedirectUrl("web", "https://m.liaoran.com"),
    "https://m.liaoran.com/auth/callback",
  );
});

test("OAuth callback parser accepts native and RNW callback URLs", () => {
  const { parseCallback } = loadOauth({ platform: "web" });

  const native = parseCallback(
    "liaoran://auth/callback?token=native&userId=user-1",
  );
  assert.equal(native.token, "native");
  assert.equal(native.userId, "user-1");

  const web = parseCallback(
    "https://m.liaoran.com/auth/callback?token=web&userId=user-2",
  );
  assert.equal(web.token, "web");
  assert.equal(web.userId, "user-2");

  assert.equal(
    parseCallback("https://m.liaoran.com/not-callback?token=web"),
    null,
  );
});

test("RNW OAuth callback can be remembered and consumed by the opener", () => {
  const localStorage = createMemoryStorage();
  const { consumeRememberedOAuthCallback, rememberOAuthCallback } = loadOauth({
    platform: "web",
    window: {
      localStorage,
      location: { origin: "https://m.liaoran.com" },
    },
  });

  const remembered = rememberOAuthCallback(
    "https://m.liaoran.com/auth/callback?token=remembered&userId=user-3",
  );

  assert.equal(remembered.token, "remembered");
  assert.equal(consumeRememberedOAuthCallback().token, "remembered");
  assert.equal(consumeRememberedOAuthCallback(), null);
});

test("RNW OAuth flow navigates the same window instead of opening a popup", async () => {
  const localStorage = createMemoryStorage();
  const assigned = [];
  const openCalls = [];
  const oauth = loadOauth({
    platform: "web",
    openAuthSessionAsync: async (...args) => {
      openCalls.push(args);
      return { type: "success", url: "https://m.liaoran.com/auth/callback" };
    },
    window: {
      localStorage,
      location: {
        origin: "https://m.liaoran.com",
        assign: (url) => {
          assigned.push(url);
        },
      },
    },
  });

  const result = await oauth.startOAuthFlow("google");

  assert.equal(result, null);
  assert.deepEqual(openCalls, []);
  assert.equal(
    assigned[0],
    "https://liaoran.com/oauth/start/google?callbackURL=https%3A%2F%2Fm.liaoran.com%2Fauth%2Fcallback",
  );
});

test("RNW OAuth flow can launch Apple sign-in", async () => {
  const assigned = [];
  const oauth = loadOauth({
    platform: "web",
    window: {
      localStorage: createMemoryStorage(),
      location: {
        origin: "https://m.liaoran.com",
        assign: (url) => {
          assigned.push(url);
        },
      },
    },
  });

  const result = await oauth.startOAuthFlow("apple");

  assert.equal(result, null);
  assert.equal(
    assigned[0],
    "https://liaoran.com/oauth/start/apple?callbackURL=https%3A%2F%2Fm.liaoran.com%2Fauth%2Fcallback",
  );
});

test("RNW callback can fetch the current cookie-backed session token", async () => {
  const calls = [];
  const { fetchCallbackSession } = loadOauth({
    platform: "web",
    fetch: async (...args) => {
      calls.push(args);
      return {
        ok: true,
        json: async () => ({ token: "cookie-token", userId: "user-4" }),
      };
    },
  });

  const data = await fetchCallbackSession();

  assert.equal(data.token, "cookie-token");
  assert.equal(data.userId, "user-4");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://liaoran.com/api/auth/mobile-session-token");
  assert.equal(calls[0][1].credentials, "include");
});
