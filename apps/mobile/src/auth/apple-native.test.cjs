const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadAppleNative({
  platform = "ios",
  credential = {
    identityToken: "apple-id-token",
    email: "z@privaterelay.appleid.com",
    fullName: { givenName: "Z", familyName: "User" },
  },
  apiPost = async () => ({ token: "session-token" }),
  applySession = async () => {},
  isAvailableAsync = async () => true,
} = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/apple-native.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const signInCalls = [];
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: (request) => {
      if (request === "expo-apple-authentication") {
        return {
          AppleAuthenticationScope: {
            FULL_NAME: "FULL_NAME",
            EMAIL: "EMAIL",
          },
          isAvailableAsync,
          signInAsync: async (options) => {
            signInCalls.push(options);
            return credential;
          },
        };
      }
      if (request === "react-native") return { Platform: { OS: platform } };
      if (request === "../api/client") {
        return {
          api: {
            post: async () => {
              throw new Error("refreshing auth client must not be used");
            },
          },
          apiWithoutAuthRefresh: { post: apiPost },
        };
      }
      if (request === "./session") return { applySession };
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "apple-native.ts" });
  return { ...mod.exports, signInCalls };
}

test("native Apple sign-in exchanges identityToken for a Liaoran session", async () => {
  const posts = [];
  const applied = [];
  const apple = loadAppleNative({
    apiPost: async (...args) => {
      posts.push(args);
      return { token: "liaoran-session-token" };
    },
    applySession: async (token) => {
      applied.push(token);
    },
  });

  const session = await apple.startNativeAppleSignIn();

  assert.equal(session.token, "liaoran-session-token");
  assert.deepEqual(JSON.parse(JSON.stringify(apple.signInCalls)), [
    { requestedScopes: ["FULL_NAME", "EMAIL"] },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(posts)), [
    [
      "/auth/sign-in/social",
      {
        provider: "apple",
        idToken: {
          token: "apple-id-token",
          user: {
            email: "z@privaterelay.appleid.com",
            name: { firstName: "Z", lastName: "User" },
          },
        },
      },
    ],
  ]);
  assert.deepEqual(applied, ["liaoran-session-token"]);
});

test("native Apple sign-in is available only on iOS when Apple reports support", async () => {
  assert.equal(
    await loadAppleNative({ platform: "ios" }).isNativeAppleSignInAvailable(),
    true,
  );
  assert.equal(
    await loadAppleNative({
      platform: "android",
    }).isNativeAppleSignInAvailable(),
    false,
  );
  assert.equal(
    await loadAppleNative({
      platform: "ios",
      isAvailableAsync: async () => false,
    }).isNativeAppleSignInAvailable(),
    false,
  );
});

test("native Apple sign-in rejects credentials without identityToken", async () => {
  const applied = [];
  const apple = loadAppleNative({
    credential: { identityToken: null },
    applySession: async (token) => {
      applied.push(token);
    },
  });

  await assert.rejects(
    () => apple.startNativeAppleSignIn(),
    /Apple identity token missing/,
  );
  assert.deepEqual(applied, []);
});

test("native Apple sign-in carries the displayed agreement version", async () => {
  const posts = [];
  const apple = loadAppleNative({
    apiPost: async (...args) => {
      posts.push(args);
      return { token: "session-token" };
    },
  });
  await apple.startNativeAppleSignIn("current-policy");
  assert.equal(posts[0][1].additionalData.agreementVersion, "current-policy");
});
