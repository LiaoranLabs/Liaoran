const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function transpileModule(file, mocks = {}) {
  const source = readFileSync(file, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(outputText, {
    exports: mod.exports,
    module: mod,
    require: (request) => {
      if (request in mocks) return mocks[request];
      return require(request);
    },
  });
  return mod.exports;
}

const attachmentPath = transpileModule(
  resolve(mobileRoot, "src/lib/task-attachment-path.ts"),
);
const filePreview = transpileModule(
  resolve(mobileRoot, "../../packages/shared/src/files/file-preview.ts"),
);
const preview = transpileModule(
  resolve(mobileRoot, "src/lib/task-attachment-preview.ts"),
  {
    "./task-attachment-path": attachmentPath,
    "@liaoran/shared/files/file-preview": filePreview,
  },
);

test("image attachment preview resolves canonical workspace paths", () => {
  assert.equal(
    preview.resolveAttachmentImagePreviewPath(
      {
        mimeType: "image/png",
        path: "/uploads/stale.png",
        uri: "/workspace?path=%2FProjects%2FLaunch%2Fhero.png",
      },
      "mobile",
    ),
    "/Projects/Launch/hero.png",
  );
});

test("legacy agent images fall back to a case-insensitive path extension", () => {
  assert.equal(
    preview.resolveAttachmentImagePreviewPath(
      { path: "/Projects/Launch/SCREENSHOT.JPG" },
      "mobile",
    ),
    "/Projects/Launch/SCREENSHOT.JPG",
  );
});

test("non-images and non-workspace image links do not get inline previews", () => {
  assert.equal(
    preview.resolveAttachmentImagePreviewPath(
      { mimeType: "application/pdf", path: "/Projects/brief.pdf" },
      "web",
    ),
    null,
  );
  assert.equal(
    preview.resolveAttachmentImagePreviewPath(
      { mimeType: "image/png", uri: "https://example.com/image.png" },
      "web",
    ),
    null,
  );
});

test("image bytes URL safely encodes workspace paths", () => {
  assert.equal(
    preview.attachmentImageBytesUrl(
      "https://liaoran.example.com/",
      "/Projects/A #1/hero image.png",
    ),
    "https://liaoran.example.com/api/workspace/file/bytes?path=%2FProjects%2FA%20%231%2Fhero%20image.png",
  );
  assert.equal(
    preview.attachmentImageBytesUrl(
      "https://liaoran.example.com/",
      "/Projects/A #1/hero image.png",
      "2026-07-16T02:55:00.000Z",
    ),
    "https://liaoran.example.com/api/workspace/file/bytes?path=%2FProjects%2FA%20%231%2Fhero%20image.png&v=2026-07-16T02%3A55%3A00.000Z",
  );
});
