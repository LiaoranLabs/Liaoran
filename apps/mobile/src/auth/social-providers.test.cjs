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

test("Android shows only Google on the native login screen", () => {
  const socialProviders = loadSocialProviders({ platform: "android" });

  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["github", "google", "apple"], {
      nativeAppleAvailable: false,
    }),
    ["google"],
  );
  assert.equal(
    socialProviders.shouldUseNativeAppleSignIn("apple", {
      nativeAppleAvailable: true,
    }),
    false,
  );
});

test("iOS keeps using native Apple sign-in only when native auth is available", () => {
  const socialProviders = loadSocialProviders({ platform: "ios" });

  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["apple"], {
      nativeAppleAvailable: false,
    }),
    [],
  );
  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["apple"], {
      nativeAppleAvailable: true,
    }),
    ["apple"],
  );
  assert.equal(
    socialProviders.shouldUseNativeAppleSignIn("apple", {
      nativeAppleAvailable: true,
    }),
    true,
  );
});
