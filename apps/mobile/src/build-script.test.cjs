const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "..");

test("RNW build clears Metro cache so app.config env changes enter dist", () => {
  const packageJson = JSON.parse(
    readFileSync(resolve(mobileRoot, "package.json"), "utf8"),
  );

  assert.match(packageJson.scripts["build:rnw"], /(^|\s)--clear(\s|$)/);
});
