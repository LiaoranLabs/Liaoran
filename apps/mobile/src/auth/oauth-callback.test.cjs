const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadOAuthCallback({
  accessToken = null,
  calls = [],
  consumedCallback = null,
  rememberedCallback = null,
  webBrowserCompletion = { type: "failed" },
  window,
} = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/oauth-callback.ts"),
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
    URL,
    window,
    require: (request) => {
      if (request === "expo-web-browser") {
        return {
          maybeCompleteAuthSession: () => {
            calls.push("web-browser.complete");
            return webBrowserCompletion;
          },
        };
      }
      if (request === "./oauth") {
        return {
          NATIVE_REDIRECT: "liaoran://auth/callback",
          consumeRememberedOAuthCallback: () => {
            calls.push("oauth.consume");
            return consumedCallback;
          },
          fetchCookieAccessToken: async () => {
            calls.push("oauth.fetch-cookie");
            return accessToken;
          },
          parseCallback: (url) => {
            const token = new URL(url).searchParams.get("token");
            if (!token) return null;
            return { token, userId: new URL(url).searchParams.get("userId") };
          },
          rememberOAuthCallback: (href) => {
            calls.push(`oauth.remember:${href}`);
            return rememberedCallback;
          },
        };
      }
      if (request === "./session") {
        return {
          applyAccessToken: async (token) => calls.push(`session.access:${token}`),
          applySession: async (token) => calls.push(`session.session:${token}`),
        };
      }
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "oauth-callback.ts" });
  return mod.exports;
}

test("same-window OAuth callback applies the URL session token before WebBrowser completion", async () => {
  const calls = [];
  const { completeOAuthCallback } = loadOAuthCallback({
    calls,
    rememberedCallback: { token: "better-auth-session", userId: "user-1" },
    webBrowserCompletion: { type: "success" },
  });

  await completeOAuthCallback({
    href: "https://m.liaoran.com/auth/callback?token=better-auth-session&userId=user-1",
    onComplete: () => calls.push("done"),
    onError: (message) => calls.push(`error:${message}`),
    shouldCompleteAuthSession: () => false,
  });

  assert.deepEqual(calls, [
    "oauth.remember:https://m.liaoran.com/auth/callback?token=better-auth-session&userId=user-1",
    "oauth.consume",
    "session.session:better-auth-session",
    "done",
  ]);
});

test("same-window OAuth callback falls back to the cross-subdomain cookie session", async () => {
  const calls = [];
  const { completeOAuthCallback } = loadOAuthCallback({
    accessToken: "cookie-access-token",
    calls,
    webBrowserCompletion: { type: "success" },
  });

  await completeOAuthCallback({
    href: "https://m.liaoran.com/auth/callback",
    onComplete: () => calls.push("done"),
    onError: (message) => calls.push(`error:${message}`),
    shouldCompleteAuthSession: () => false,
  });

  assert.deepEqual(calls, [
    "oauth.remember:https://m.liaoran.com/auth/callback",
    "oauth.consume",
    "oauth.fetch-cookie",
    "session.access:cookie-access-token",
    "done",
  ]);
});

test("native OAuth handoff redirects to the app scheme instead of logging into RNW", async () => {
  const calls = [];
  const redirects = [];
  const { completeOAuthCallback } = loadOAuthCallback({
    calls,
    window: {
      location: {
        href: "https://m.liaoran.com/auth/callback?native=1&token=better-auth-session&userId=user-1",
        replace: (url) => redirects.push(url),
      },
    },
  });

  await completeOAuthCallback({
    onComplete: () => calls.push("done"),
    onError: (message) => calls.push(`error:${message}`),
    shouldCompleteAuthSession: () => false,
  });

  assert.deepEqual(calls, []);
  assert.deepEqual(redirects, [
    "liaoran://auth/callback?token=better-auth-session&userId=user-1",
  ]);
});

test("popup OAuth callback still lets WebBrowser notify the opener", async () => {
  const calls = [];
  const { completeOAuthCallback } = loadOAuthCallback({
    calls,
    webBrowserCompletion: { type: "success" },
  });

  await completeOAuthCallback({
    href: "https://m.liaoran.com/auth/callback",
    onComplete: () => calls.push("done"),
    onError: (message) => calls.push(`error:${message}`),
    shouldCompleteAuthSession: () => true,
  });

  assert.deepEqual(calls, [
    "oauth.remember:https://m.liaoran.com/auth/callback",
    "oauth.consume",
    "web-browser.complete",
  ]);
});
