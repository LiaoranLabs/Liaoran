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

test("OAuth flow always uses the cloud launcher with the native handoff", async () => {
  const openCalls = [];
  const oauth = loadOauth({
    platform: "web",
    openAuthSessionAsync: async (...args) => {
      openCalls.push(args);
      return { type: "cancel" };
    },
    window: {
      localStorage: createMemoryStorage(),
      location: { origin: "https://m.liaoran.com" },
    },
  });

  const result = await oauth.startOAuthFlow("google");

  assert.equal(result, null);
  assert.equal(
    openCalls[0][0],
    "https://liaoran.com/oauth/start/google?callbackURL=https%3A%2F%2Fm.liaoran.com%2Fauth%2Fcallback%3Fnative%3D1",
  );
  assert.equal(openCalls[0][1], "liaoran://auth/callback");
});

test("native OAuth flow uses mobile web as a handoff but waits for the app scheme", async () => {
  const openCalls = [];
  const applied = [];
  const oauth = loadOauth({
    platform: "ios",
    openAuthSessionAsync: async (...args) => {
      openCalls.push(args);
      return {
        type: "success",
        url: "liaoran://auth/callback?token=native-session&userId=user-4",
      };
    },
    applySession: async (token) => {
      applied.push(token);
    },
  });

  const result = await oauth.startOAuthFlow("github");

  assert.equal(result.token, "native-session");
  assert.deepEqual(applied, ["native-session"]);
  assert.equal(
    openCalls[0][0],
    "https://liaoran.com/oauth/start/github?callbackURL=https%3A%2F%2Fm.liaoran.com%2Fauth%2Fcallback%3Fnative%3D1",
  );
  assert.equal(openCalls[0][1], "liaoran://auth/callback");
});

test("native browser sign-out opens the auth-origin cookie clearing handoff", async () => {
  const openCalls = [];
  const oauth = loadOauth({
    platform: "android",
    openAuthSessionAsync: async (...args) => {
      openCalls.push(args);
      return {
        type: "success",
        url: "liaoran://auth/callback?signedOut=1",
      };
    },
  });

  await oauth.signOutBrowserSession();

  assert.equal(openCalls.length, 1);
  assert.equal(
    openCalls[0][0],
    "https://liaoran.com/oauth/sign-out?callbackURL=liaoran%3A%2F%2Fauth%2Fcallback",
  );
  assert.equal(openCalls[0][1], "liaoran://auth/callback");
});

test("RNW browser sign-out leaves cookie clearing to the credentialed fetch", async () => {
  const openCalls = [];
  const oauth = loadOauth({
    platform: "web",
    openAuthSessionAsync: async (...args) => {
      openCalls.push(args);
      return { type: "cancel" };
    },
  });

  await oauth.signOutBrowserSession();

  assert.deepEqual(openCalls, []);
});

test("RNW callback can fetch a cookie-backed access JWT", async () => {
  const calls = [];
  const { fetchCookieAccessToken } = loadOauth({
    platform: "web",
    fetch: async (...args) => {
      calls.push(args);
      return {
        ok: true,
        json: async () => ({ token: "cookie-access-token", expiresAt: 123 }),
      };
    },
  });

  const token = await fetchCookieAccessToken();

  assert.equal(token, "cookie-access-token");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://liaoran.com/api/auth/access-token");
  assert.equal(calls[0][1].method, "POST");
  assert.equal(calls[0][1].credentials, "include");
});
