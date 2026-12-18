const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { resolve } = require("node:path");
const test = require("node:test");
const {
  writeCloudflarePagesFiles,
} = require("../../scripts/write-rnw-cloudflare-files.cjs");

test("RNW Pages keeps the app root local and redirects login and localized homepages", () => {
  const outputDir = mkdtempSync(resolve(tmpdir(), "liaoran-rnw-dist-"));
  try {
    writeCloudflarePagesFiles(outputDir);

    assert.equal(
      readFileSync(resolve(outputDir, "_redirects"), "utf8"),
      [
        "/login https://liaoran.com/login 302",
        "/login/ https://liaoran.com/login 302",
        "/en https://liaoran.com/en/ 302",
        "/en/ https://liaoran.com/en/ 302",
        "/zh https://liaoran.com/zh/ 302",
        "/zh/ https://liaoran.com/zh/ 302",
        "/* /index.html 200",
        "",
      ].join("\n"),
    );
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
});
