const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("settings sign-out revokes remote push token before clearing auth", () => {
  const source = readFileSync(
    resolve(mobileRoot, "app/(tabs)/settings.tsx"),
    "utf8",
  );

  assert.match(source, /revokeRemotePushToken/);

  const revokeIndex = source.indexOf("await revokeRemotePushToken()");
  const signOutIndex = source.indexOf('api.post("/auth/sign-out")');
  const clearIndex = source.indexOf("await tokens.clear()");

  assert.notEqual(revokeIndex, -1);
  assert.notEqual(signOutIndex, -1);
  assert.notEqual(clearIndex, -1);
  assert.ok(revokeIndex < signOutIndex);
  assert.ok(revokeIndex < clearIndex);
});
