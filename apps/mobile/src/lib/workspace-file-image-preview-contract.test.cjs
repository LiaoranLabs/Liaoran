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

test("workspace SVG viewer parses authenticated text with the native renderer", () => {
  assert.match(
    source,
    /import \{ SvgFilePreview \} from "\.\.\/\.\.\/src\/components\/svg-file-preview"/,
  );

  const svgBranch = source.slice(
    source.indexOf('kind === "svg"'),
    source.indexOf('kind === "html" && htmlMode'),
  );
  assert.match(svgBranch, /<SvgFilePreview/);
  assert.match(svgBranch, /xml=\{data\.content\}/);
  assert.match(svgBranch, /FILE_PREVIEW_MAX_BYTES/);
  assert.doesNotMatch(svgBranch, /<AuthenticatedImage/);
  assert.doesNotMatch(svgBranch, /<FilePreviewFrame/);

  const svgPreviewSource = readFileSync(
    resolve(mobileRoot, "src/components/svg-file-preview.tsx"),
    "utf8",
  );
  assert.match(svgPreviewSource, /parse\(xml,/);
  assert.match(svgPreviewSource, /validateNativeSvgPreviewAst/);
  assert.match(svgPreviewSource, /<SvgAst[\s\S]*override=\{\{/);
});
