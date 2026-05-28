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

test("RNW deploy publishes the static dist directory to Cloudflare Pages", () => {
  const packageJson = JSON.parse(
    readFileSync(resolve(mobileRoot, "package.json"), "utf8"),
  );
  const wranglerConfig = JSON.parse(
    readFileSync(resolve(mobileRoot, "wrangler.jsonc"), "utf8"),
  );

  assert.equal(wranglerConfig.name, "liaoran-mobile");
  assert.equal(wranglerConfig.pages_build_output_dir, "./dist");
  assert.match(packageJson.scripts["deploy:rnw"], /(^|\s)build:rnw(\s|$)/);
  assert.match(packageJson.scripts["deploy:rnw"], /wrangler pages deploy/);
  assert.match(packageJson.scripts["deploy:rnw"], /--cwd \.\.\/mobile/);
  assert.match(packageJson.scripts["deploy:rnw"], /(^|\s)\.\/dist(\s|$)/);
  assert.match(packageJson.scripts["deploy:rnw"], /--project-name liaoran-mobile/);
});
