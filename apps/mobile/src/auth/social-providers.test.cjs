const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadSocialProviders({ platform = "ios" } = {}) {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/social-providers.ts"),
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
      return require(request);
    },
  };

  vm.runInNewContext(outputText, sandbox, { filename: "social-providers.ts" });
  return mod.exports;
}

test("native app login shows GitHub, Google, and Apple", () => {
  const socialProviders = loadSocialProviders({ platform: "android" });

  assert.deepEqual(
    Array.from(
      socialProviders.getLoginSocialProviders({
        nativeAppleAvailable: false,
        socialProviders: [],
      }),
    ),
    ["github", "google", "apple"],
  );
  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["github", "google", "apple"], {
      nativeAppleAvailable: false,
    }),
    ["github", "google", "apple"],
  );
  assert.equal(
    socialProviders.shouldUseNativeAppleSignIn("apple", {
      nativeAppleAvailable: true,
    }),
    false,
  );
});

test("iOS keeps web OAuth providers visible and uses native Apple when available", () => {
  const socialProviders = loadSocialProviders({ platform: "ios" });

  assert.deepEqual(
    Array.from(
      socialProviders.getLoginSocialProviders({
        nativeAppleAvailable: true,
        socialProviders: [],
      }),
    ),
    ["github", "google", "apple"],
  );
  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["github", "google", "apple"], {
      nativeAppleAvailable: false,
    }),
    ["github", "google", "apple"],
  );
  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["github", "google", "apple"], {
      nativeAppleAvailable: true,
    }),
    ["github", "google", "apple"],
  );
  assert.equal(
    socialProviders.shouldUseNativeAppleSignIn("apple", {
      nativeAppleAvailable: true,
    }),
    true,
  );
  assert.equal(
    socialProviders.shouldUseNativeAppleSignIn("apple", {
      nativeAppleAvailable: false,
    }),
    false,
  );
  assert.equal(
    socialProviders.shouldUseNativeAppleSignIn("github", {
      nativeAppleAvailable: true,
    }),
    false,
  );
  assert.equal(
    socialProviders.shouldUseNativeAppleSignIn("google", {
      nativeAppleAvailable: true,
    }),
    false,
  );
});
