const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "..");

function readPngSize(relativePath) {
  const absolutePath = resolve(mobileRoot, relativePath);

  assert.ok(existsSync(absolutePath), `${relativePath} should exist`);

  const bytes = readFileSync(absolutePath);
  assert.equal(
    bytes.subarray(0, 8).toString("hex"),
    "89504e470d0a1a0a",
    `${relativePath} should be a PNG`,
  );

  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

test("Expo mobile app config defines native and web icons", () => {
  const { expo } = require("../app.config.js");

  assert.equal(expo.icon, "./assets/icon.png");
  assert.deepEqual(expo.android.adaptiveIcon, {
    foregroundImage: "./assets/adaptive-icon.png",
    backgroundColor: "#0f1011",
  });
  assert.equal(expo.web.favicon, "./assets/favicon.png");

  for (const iconPath of [
    "assets/icon.png",
    "assets/adaptive-icon.png",
    "assets/favicon.png",
  ]) {
    assert.deepEqual(readPngSize(iconPath), { width: 1024, height: 1024 });
  }
});
