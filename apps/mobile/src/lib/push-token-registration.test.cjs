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
  assert.doesNotMatch(source, /description/);
  assert.doesNotMatch(source, /checklist/);
});

test("mobile root layout registers push tokens", () => {
  const layout = fs.readFileSync(
    path.join(__dirname, "../../app/_layout.tsx"),
    "utf8",
  );
  assert.match(layout, /registerRemotePushToken/);
  assert.match(layout, /PushRegistrationBridge/);
});
