const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { resolve } = require("node:path");
const test = require("node:test");
const { writeCloudflarePagesFiles } = require("../scripts/write-rnw-cloudflare-files.cjs");

const mobileRoot = resolve(__dirname, "..");

test("RNW build clears Metro cache so app.config env changes enter dist", () => {
  const packageJson = JSON.parse(
    readFileSync(resolve(mobileRoot, "package.json"), "utf8"),
  );

  assert.match(packageJson.scripts["build:rnw"], /(^|\s)--clear(\s|$)/);
  assert.match(
    packageJson.scripts["build:rnw"],
    /node scripts\/write-rnw-cloudflare-files\.cjs/,
  );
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

test("RNW build writes Cloudflare Pages SPA fallback", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeCloudflarePagesFiles(outputDir);
    assert.equal(
      readFileSync(resolve(outputDir, "_redirects"), "utf8"),
      "/* /index.html 200\n",
    );
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});
