const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile login renders the localized brand name", () => {
  const source = readFileSync(
    resolve(mobileRoot, "app/(auth)/login.tsx"),
    "utf8",
  );

  assert.match(source, /useI18n/);
  assert.match(source, /t\("brand\.displayName"\)/);
  assert.doesNotMatch(source, />Liaoran<\/Text>/);
});

test("mobile login shows an animated loading state while auth is submitting", () => {
  const source = readFileSync(
    resolve(mobileRoot, "app/(auth)/login.tsx"),
    "utf8",
  );

  assert.match(source, /submitting\s*&&\s*\(/);
  assert.match(source, /testID="login-submit-loading"/);
  assert.match(source, /accessibilityRole="progressbar"/);

  const loadingIndex = source.indexOf('testID="login-submit-loading"');
  const loadingBlock = source.slice(loadingIndex, loadingIndex + 600);
  assert.match(loadingBlock, /<ActivityIndicator[\s\S]*size="small"/);
  assert.match(loadingBlock, /signing in…/);

  assert.match(source, /!\s*submitting\s*&&[\s\S]*socialProviders\.map/);
  assert.match(
    source,
    /!modes\.data\?\.emailAndPassword\s*&&[\s\S]*shouldUseNativeAppleSignIn/,
  );
  assert.doesNotMatch(
    source,
    /!\s*modes\.data\?\.emailAndPassword\s*&&[\s\S]*socialProviders\.map/,
  );
});

test("mobile login can recover when auth modes fail before network permission is granted", () => {
  const source = readFileSync(
    resolve(mobileRoot, "app/(auth)/login.tsx"),
    "utf8",
  );

  assert.match(source, /AppState/);
  assert.match(source, /AppState\.addEventListener\("change"/);
  assert.match(source, /AUTH_MODES_AUTO_RETRY_COOLDOWN_MS\s*=\s*15_000/);
  assert.match(source, /lastAuthModesAutoRetryAtRef/);
  assert.match(source, /!modes\.isRefetching[\s\S]*modes\.refetch\(\)/);
  assert.match(
    source,
    /now - lastAuthModesAutoRetryAtRef\.current[\s\S]*<[\s\S]*AUTH_MODES_AUTO_RETRY_COOLDOWN_MS/,
  );
  assert.match(source, /onPress=\{\(\) => void modes\.refetch\(\)\}/);
  assert.match(source, /disabled=\{modes\.isRefetching\}/);
  assert.match(source, /try again/);
});
