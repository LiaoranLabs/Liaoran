const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadNativeIntent() {
  const source = readFileSync(resolve(mobileRoot, "app/+native-intent.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports, URL },
    { filename: "+native-intent.ts" },
  );
  return mod.exports;
}

test("native intent rewrites installed app scheme root to the app root route", () => {
  const { redirectSystemPath } = loadNativeIntent();

  assert.equal(
    redirectSystemPath({ path: "liaoran:///", initial: true }),
    "/",
  );
});

test("native intent preserves task detail paths from both scheme URL forms", () => {
  const { redirectSystemPath } = loadNativeIntent();
  const id = "5b986158-0a8b-48eb-bc4e-0b297a9d280f";

  assert.equal(
    redirectSystemPath({ path: `liaoran://tasks/${id}`, initial: false }),
    `/tasks/${id}`,
  );
  assert.equal(
    redirectSystemPath({ path: `liaoran:///tasks/${id}`, initial: false }),
    `/tasks/${id}`,
  );
});

test("native intent keeps OAuth callback links out of Expo Router routes", () => {
  const { redirectSystemPath } = loadNativeIntent();

  assert.equal(
    redirectSystemPath({
      path: "liaoran://auth/callback?token=secret&userId=user",
      initial: false,
    }),
    "/",
  );
});

test("native intent leaves development-client URLs untouched", () => {
  const { redirectSystemPath } = loadNativeIntent();
  const url =
    "expo-development-client://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081";

  assert.equal(redirectSystemPath({ path: url, initial: true }), url);
});

test("native intent keeps app-scheme development-client launch URLs out of app routes", () => {
  const { redirectSystemPath } = loadNativeIntent();
  const url =
    "liaoran://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8081";

  assert.equal(redirectSystemPath({ path: url, initial: true }), "/");
});

test("native intent leaves already-normalized app paths untouched", () => {
  const { redirectSystemPath } = loadNativeIntent();
  const path = "/tasks/5b986158-0a8b-48eb-bc4e-0b297a9d280f";

  assert.equal(redirectSystemPath({ path, initial: false }), path);
});
