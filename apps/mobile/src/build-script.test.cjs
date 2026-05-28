const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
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

test("RNW build patches the SPA shell for phone viewport coverage", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeFileSync(
      resolve(outputDir, "index.html"),
      [
        '<html lang="en">',
        "<head>",
        [
          '<meta name="viewport"',
          'content="width=device-width, initial-scale=1, shrink-to-fit=no" />',
        ].join(" "),
        "</head>",
        "<body>",
        '<div id="root"></div>',
        "</body>",
        "</html>",
      ].join("\n"),
    );
    writeCloudflarePagesFiles(outputDir);
    writeCloudflarePagesFiles(outputDir);
    const html = readFileSync(resolve(outputDir, "index.html"), "utf8");

    assert.match(html, /viewport-fit=cover/);
    assert.match(html, /maximum-scale=1/);
    assert.match(html, /name="theme-color" content="#0f1011"/);
    assert.match(html, /apple-mobile-web-app-capable/);
    assert.match(html, /apple-mobile-web-app-status-bar-style/);
    assert.match(html, /id="liaoran-viewport"/);
    assert.match(html, /100dvh/);
    assert.match(html, /input,\ntextarea,\nselect/);
    assert.match(html, /font-size: 16px !important/);
    assert.equal((html.match(/id="liaoran-viewport"/g) ?? []).length, 1);
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});

test("native app uses the default theme color for Android system bars", () => {
  const config = require("../app.config.js");

  assert.equal(config.expo.backgroundColor, "#0f1011");
  assert.equal(config.expo.androidStatusBar.backgroundColor, "#0f1011");
  assert.equal(config.expo.androidStatusBar.barStyle, "light-content");
  assert.equal(config.expo.androidNavigationBar.backgroundColor, "#0f1011");
  assert.equal(config.expo.androidNavigationBar.barStyle, "light-content");
  assert.equal(config.expo.androidNavigationBar.enforceContrast, false);
});
