const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const source = fs.readFileSync(
  path.join(__dirname, "push-token-registration.ts"),
  "utf8",
);

test("mobile push registration gets an Expo token with projectId", () => {
  assert.match(source, /getExpoPushTokenAsync\(\{\s*projectId\s*\}\)/s);
  assert.match(
    source,
    /Constants\?\.expoConfig\?\.extra\?\.eas\?\.projectId/,
  );
  assert.match(source, /Constants\?\.easConfig\?\.projectId/);
});

test("mobile push registration posts only token metadata", () => {
  assert.match(source, /api\.post\("\/mobile\/push-tokens"/);
  assert.match(source, /token/);
  assert.match(source, /platform/);
  assert.match(source, /deviceId/);
  assert.match(source, /appVersion/);
  assert.match(source, /LAST_PUSH_TOKEN_KEY/);
  assert.match(source, /SecureStore\.setItemAsync\(LAST_PUSH_TOKEN_KEY,\s*token\)/);
  assert.doesNotMatch(source, /description/);
  assert.doesNotMatch(source, /checklist/);
});

test("mobile push registration can revoke the last registered token", () => {
  assert.match(source, /export async function revokeRemotePushToken/);
  assert.match(source, /SecureStore\.getItemAsync\(LAST_PUSH_TOKEN_KEY\)/);
  assert.match(
    source,
    /api\.delete\(`\/mobile\/push-tokens\/\$\{encodeURIComponent\(token\)\}`\)/,
  );
  assert.match(source, /SecureStore\.deleteItemAsync\(LAST_PUSH_TOKEN_KEY\)/);
});

test("mobile root layout registers push tokens", () => {
  const layout = fs.readFileSync(
    path.join(__dirname, "../../app/_layout.tsx"),
    "utf8",
  );
  assert.match(layout, /registerRemotePushToken/);
  assert.match(layout, /PushRegistrationBridge/);
});
