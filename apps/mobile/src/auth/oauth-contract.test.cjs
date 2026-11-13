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
      if (request === "@liaoran/shared") {
        return {
          normalizeAuthFailure: (code, provider) => {
            const normalized = String(code ?? "").toLowerCase();
            if (
              !normalized ||
              [
                "access_denied",
                "err_request_canceled",
                "user_cancelled_authorize",
              ].includes(normalized)
            ) {
              return null;
            }
            return provider === "apple" && normalized === "email_not_found"
              ? "apple_email_unavailable"
              : "oauth_failed";
          },
        };
      }
      if (request === "react-native") return { Platform: { OS: platform } };
      if (request === "../lib/env") return { CLOUD_URL: "https://liaoran.com" };
      if (request === "../lib/locale-preference") {
        return { getStoredLocalePreference: async () => "zh-CN" };
      }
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
  assert.equal(native.kind, "success");
  assert.equal(native.token, "native");
  assert.equal(native.userId, "user-1");

  const web = parseCallback(
    "https://m.liaoran.com/auth/callback?token=web&userId=user-2",
  );
  assert.equal(web.kind, "success");
  assert.equal(web.token, "web");
  assert.equal(web.userId, "user-2");

  assert.equal(
    parseCallback("https://m.liaoran.com/not-callback?token=web"),
    null,
  );
});

test("OAuth callback parser preserves only the provider and error code", () => {
  const { parseCallback } = loadOauth({ platform: "web" });

  const result = parseCallback(
    "liaoran://auth/callback?error=email_not_found&error_description=sensitive&provider=apple",
  );

  assert.equal(result.kind, "error");
  assert.equal(result.code, "email_not_found");
  assert.equal(result.provider, "apple");
  assert.equal("error_description" in result, false);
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

  assert.equal(remembered.kind, "success");
  assert.equal(remembered.token, "remembered");
  const consumed = consumeRememberedOAuthCallback();
  assert.equal(consumed.kind, "success");
  assert.equal(consumed.token, "remembered");
  assert.equal(consumeRememberedOAuthCallback(), null);
});

test("native web login flow starts the selected provider directly", async () => {
  const openCalls = [];
  const oauth = loadOauth({
    platform: "android",
    openAuthSessionAsync: async (...args) => {
      openCalls.push(args);
      return { type: "cancel" };
    },
  });

  const result = await oauth.startWebLoginFlow("google");

  assert.equal(result, null);
  assert.equal(
    openCalls[0][0],
    "https://liaoran.com/oauth/start/google?callbackURL=liaoran%3A%2F%2Fauth%2Fcallback&errorCallbackURL=liaoran%3A%2F%2Fauth%2Fcallback%3Fprovider%3Dgoogle",
  );
  assert.equal(openCalls[0][1], "liaoran://auth/callback");
});

test("OAuth launcher builds a provider-aware RNW error callback", () => {
  const { buildOAuthLauncherURL } = loadOauth({ platform: "web" });
  const launcher = new URL(
    buildOAuthLauncherURL("apple", "https://m.liaoran.com/auth/callback"),
  );

  assert.equal(launcher.pathname, "/oauth/start/apple");
  assert.equal(
    launcher.searchParams.get("callbackURL"),
    "https://m.liaoran.com/auth/callback",
  );
  assert.equal(
    launcher.searchParams.get("errorCallbackURL"),
    "https://m.liaoran.com/auth/callback?provider=apple",
  );
});

test("native web login flow waits for the app scheme", async () => {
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

  const result = await oauth.startWebLoginFlow("google");

  assert.equal(result.kind, "success");
  assert.equal(result.token, "native-session");
  assert.deepEqual(applied, ["native-session"]);
  assert.equal(
    openCalls[0][0],
    "https://liaoran.com/oauth/start/google?callbackURL=liaoran%3A%2F%2Fauth%2Fcallback&errorCallbackURL=liaoran%3A%2F%2Fauth%2Fcallback%3Fprovider%3Dgoogle",
  );
  assert.equal(openCalls[0][1], "liaoran://auth/callback");
});

test("native web login returns a safe Apple failure and hides cancellation", async () => {
  const appleFailure = loadOauth({
    authResult: {
      type: "success",
      url: "liaoran://auth/callback?error=email_not_found&error_description=raw&provider=apple",
    },
  });
  const cancelled = loadOauth({
    authResult: {
      type: "success",
      url: "liaoran://auth/callback?error=access_denied&provider=apple",
    },
  });

  const failure = await appleFailure.startWebLoginFlow("apple");
  assert.equal(failure.kind, "error");
  assert.equal(failure.code, "email_not_found");
  assert.equal(failure.provider, "apple");
  assert.equal(await cancelled.startWebLoginFlow("apple"), null);
});

test("Apple retry cancellation keeps the callback failure visible", () => {
  const callbackSource = readFileSync(
    resolve(mobileRoot, "app/auth/callback.tsx"),
    "utf8",
  );
  const retryHandler = callbackSource.slice(
    callbackSource.indexOf("async function retryAppleSignIn()"),
    callbackSource.indexOf("\n  return ("),
  );

  assert.doesNotMatch(retryHandler, /setFailure\(null\)/);
  assert.match(
    retryHandler,
    /const result = await startWebLoginFlow\("apple"\);\s*if \(!result\) \{[\s\S]*?return;\s*\}/,
  );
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
  assert.equal(calls[0][1].headers["x-liaoran-locale"], "zh-CN");
});

test("OAuth launcher carries the agreement version into the browser flow", async () => {
  const launches = [];
  const oauth = loadOauth({
    openAuthSessionAsync: async (...args) => {
      launches.push(args);
      return { type: "cancel" };
    },
  });
  await oauth.startWebLoginFlow("google", "current-policy");
  const url = new URL(launches[0][0]);
  assert.equal(url.searchParams.get("agreementVersion"), "current-policy");
});
