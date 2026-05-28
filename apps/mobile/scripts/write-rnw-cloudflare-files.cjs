const { mkdirSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");

const distDir = resolve(__dirname, "../dist");

function writeCloudflarePagesFiles(outputDir = distDir) {
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(resolve(outputDir, "_redirects"), "/* /index.html 200\n");
}

if (require.main === module) {
  writeCloudflarePagesFiles();
}

module.exports = { writeCloudflarePagesFiles };
