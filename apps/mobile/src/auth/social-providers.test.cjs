const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadSocialProviders(platform = "ios") {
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

  vm.runInNewContext(outputText, sandbox, {
    filename: "social-providers.ts",
  });
  return mod.exports;
}

test("Android native login hides Apple social provider", () => {
  const { getVisibleSocialProviders } = loadSocialProviders("android");

  assert.deepEqual(
    getVisibleSocialProviders(["github", "apple", "google"], {
      nativeAppleAvailable: true,
    }),
    ["github", "google"],
  );
});

test("iOS native login shows Apple only when native Apple sign-in is available", () => {
  const { getVisibleSocialProviders } = loadSocialProviders("ios");

  assert.deepEqual(
    getVisibleSocialProviders(["github", "apple"], {
      nativeAppleAvailable: false,
    }),
    ["github"],
  );
  assert.deepEqual(
    getVisibleSocialProviders(["github", "apple"], {
      nativeAppleAvailable: true,
    }),
    ["github", "apple"],
  );
});

test("RNW keeps Apple on the web OAuth path", () => {
  const { getVisibleSocialProviders } = loadSocialProviders("web");

  assert.deepEqual(
    getVisibleSocialProviders(["github", "apple"], {
      nativeAppleAvailable: false,
    }),
    ["github", "apple"],
  );
});

test("RNW dev login shows the three OAuth providers even before server config loads them", () => {
  const { getLoginSocialProviders } = loadSocialProviders("web");

  assert.deepEqual(
    [...getLoginSocialProviders({
      emailAndPassword: true,
      socialProviders: [],
      nativeAppleAvailable: false,
    })],
    ["github", "google", "apple"],
  );
});

test("native dev login also shows the three OAuth providers", () => {
  const { getLoginSocialProviders } = loadSocialProviders("android");

  assert.deepEqual(
    [...getLoginSocialProviders({
      emailAndPassword: true,
      socialProviders: [],
      nativeAppleAvailable: false,
    })],
    ["github", "google", "apple"],
  );
});
