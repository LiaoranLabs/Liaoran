const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");
const sharedRoot = resolve(mobileRoot, "../../packages/shared");

/** Transpile one TS module to CJS and evaluate it with a custom
 * require — node can't load the shared package's TS sources directly
 * from a .cjs test. */
function loadTsModule(path, requireImpl, filename) {
  const source = readFileSync(path, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports, require: requireImpl },
    { filename },
  );
  return mod.exports;
}

function loadSocialProviders({ platform = "ios" } = {}) {
  return loadTsModule(
    resolve(mobileRoot, "src/auth/social-providers.ts"),
    (request) => {
      if (request === "react-native") return { Platform: { OS: platform } };
      // The shared barrel drags in the whole package (which node cannot
      // resolve from a CJS test); the login contract lives in the
      // dependency-free auth module — load THAT, so the test sees the
      // real LOGIN_SOCIAL_PROVIDERS instead of a drift-prone mock.
      if (request === "@liaoran/shared") {
        return loadTsModule(
          resolve(sharedRoot, "src/auth.ts"),
          require,
          "shared-auth.ts",
        );
      }
      return require(request);
    },
    "social-providers.ts",
  );
}

test("native app login shows Google and Apple", () => {
  const socialProviders = loadSocialProviders({ platform: "android" });

  assert.deepEqual(
    Array.from(
      socialProviders.getLoginSocialProviders({
        nativeAppleAvailable: false,
        socialProviders: [],
      }),
    ),
    ["google", "apple"],
  );
  // Removed providers (e.g. github) reported by a stale server are
  // filtered out on native platforms.
  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["github", "google", "apple"], {
      nativeAppleAvailable: false,
    }),
    ["google", "apple"],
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
    ["google", "apple"],
  );
  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["github", "google", "apple"], {
      nativeAppleAvailable: false,
    }),
    ["google", "apple"],
  );
  assert.deepEqual(
    socialProviders.getVisibleSocialProviders(["github", "google", "apple"], {
      nativeAppleAvailable: true,
    }),
    ["google", "apple"],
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
    socialProviders.shouldUseNativeAppleSignIn("google", {
      nativeAppleAvailable: true,
    }),
    false,
  );
});
