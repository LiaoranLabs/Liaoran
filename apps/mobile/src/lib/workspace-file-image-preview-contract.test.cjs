const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");
const source = readFileSync(
  resolve(mobileRoot, "app/workspace/file.tsx"),
  "utf8",
);

test("workspace image viewer uses the authenticated cross-platform loader", () => {
  assert.match(
    source,
    /import \{ AuthenticatedImage \} from "\.\.\/\.\.\/src\/components\/authenticated-image"/,
  );

  const imageBranch = source.slice(
    source.indexOf('kind === "image"'),
    source.indexOf('kind === "pdf"'),
  );
  assert.match(imageBranch, /<AuthenticatedImage/);
  assert.match(imageBranch, /uri=\{bytesUrl\}/);
  assert.match(imageBranch, /headers=\{authHeaders\}/);
  assert.match(imageBranch, /onRequestError=\{handleImageError\}/);
  assert.doesNotMatch(imageBranch, /<Image\b/);
});

test("workspace file classification enables RNW image formats", () => {
  assert.match(
    source,
    /classifyFilePreview\(path, stat\?\.mimeType, \{\s*platform: Platform\.OS === "web" \? "web" : "mobile",\s*\}\)/,
  );
});
