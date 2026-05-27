import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyFilePreview,
  isMarkdownPreviewPath,
  patchHtmlAnchors,
} from "./file-preview.ts";

describe("file preview classification", () => {
  it("classifies common previewable file types", () => {
    assert.equal(classifyFilePreview("/notes/plan.md", null), "markdown");
    assert.equal(classifyFilePreview("/notes/README.MDX", null), "markdown");
    assert.equal(classifyFilePreview("/notes/spec.markdown", null), "markdown");
    assert.equal(classifyFilePreview("/notes/page.html", null), "html");
    assert.equal(classifyFilePreview("/notes/doc.pdf", null), "pdf");
    assert.equal(classifyFilePreview("/notes/image.png", null), "image");
    assert.equal(classifyFilePreview("/notes/data.json", null), "text");
    assert.equal(classifyFilePreview("/notes/.env", null), "text");
    assert.equal(classifyFilePreview("/notes/archive.zip", null), "unsupported");
  });

  it("keeps platform-specific image extension behavior explicit", () => {
    assert.equal(classifyFilePreview("/icons/logo.svg", null), "unsupported");
    assert.equal(
      classifyFilePreview("/icons/logo.svg", null, { platform: "web" }),
      "image",
    );
  });

  it("detects markdown paths directly", () => {
    assert.equal(isMarkdownPreviewPath("/notes/plan.md"), true);
    assert.equal(isMarkdownPreviewPath("/notes/plan.txt"), false);
    assert.equal(isMarkdownPreviewPath("/notes/md"), false);
  });
});

describe("patchHtmlAnchors", () => {
  it("injects the anchor patch before the closing body tag", () => {
    const patched = patchHtmlAnchors("<html><body><h1>Doc</h1></body></html>");

    assert.match(patched, /addEventListener\('click'/);
    assert.match(patched, /<\/script><\/body><\/html>$/);
  });

  it("appends the anchor patch when a body tag is omitted", () => {
    const patched = patchHtmlAnchors("<h1>Doc</h1>");

    assert.match(patched, /^<h1>Doc<\/h1>\n<script>/);
  });
});
