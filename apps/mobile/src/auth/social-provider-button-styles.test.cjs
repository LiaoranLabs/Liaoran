const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadButtonStyles() {
  const source = readFileSync(
    resolve(mobileRoot, "src/auth/social-provider-button-styles.ts"),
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
    require,
  };

  vm.runInNewContext(outputText, sandbox, {
    filename: "social-provider-button-styles.ts",
  });
  return mod.exports;
}

test("OAuth buttons use provider-specific brand surfaces", () => {
  const { getSocialProviderButtonStyles } = loadButtonStyles();

  const github = getSocialProviderButtonStyles("github");
  assert.equal(github.labelKey, "login.continueWithGithub");
  assert.equal(github.mark, undefined);
  assert.match(github.buttonClassName, /justify-center/);
  assert.doesNotMatch(github.buttonClassName, /justify-start/);
  assert.match(github.contentClassName, /w-56/);
  assert.match(github.contentClassName, /justify-start/);
  assert.match(github.logoClassName, /shrink-0/);
  assert.doesNotMatch(github.logoClassName, /absolute/);
  assert.match(github.textClassName, /text-left/);
  assert.doesNotMatch(github.textClassName, /text-center/);
  assert.match(github.buttonClassName, /bg-\[#24292f\]/);
  assert.match(github.textClassName, /text-white/);

  const google = getSocialProviderButtonStyles("google");
  assert.equal(google.labelKey, "login.continueWithGoogle");
  assert.equal(google.mark, undefined);
  assert.match(google.buttonClassName, /bg-white/);
  assert.match(google.buttonClassName, /border-\[#747775\]/);
  assert.match(google.textClassName, /text-\[#1F1F1F\]/);

  const apple = getSocialProviderButtonStyles("apple");
  assert.equal(apple.labelKey, "login.continueWithApple");
  assert.equal(apple.mark, undefined);
  assert.match(apple.contentClassName, /w-56/);
  assert.match(apple.logoClassName, /shrink-0/);
  assert.equal(apple.logoSize, 22);
  assert.match(apple.buttonClassName, /bg-black/);
  assert.match(apple.textClassName, /text-white/);
});
