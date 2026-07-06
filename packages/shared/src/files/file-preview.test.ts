import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyFilePreview,
  isMarkdownPreviewPath,
  looksLikeTextContent,
  patchHtmlAnchors,
  previewNeedsTextContent,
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

describe("looksLikeTextContent", () => {
  it("accepts empty and plain text", () => {
    assert.equal(looksLikeTextContent(""), true);
    assert.equal(looksLikeTextContent("hello\nworld\t!"), true);
  });

  it("tolerates a stray escape sequence below the 1% threshold", () => {
    const text = "x".repeat(500) + "\u001b[31m";
    assert.equal(looksLikeTextContent(text), true);
  });

  it("rejects replacement chars and NULs (binary through utf-8 decode)", () => {
    assert.equal(looksLikeTextContent("PNG\uFFFD\uFFFDdata"), false);
    assert.equal(looksLikeTextContent("abc\u0000def"), false);
  });

  it("rejects control-character-dense content", () => {
    assert.equal(looksLikeTextContent("\u0001\u0002\u0003abc"), false);
  });
});

describe("previewNeedsTextContent", () => {
  it("skips the text fetch for bytes-route kinds", () => {
    assert.equal(previewNeedsTextContent("/a/photo.png"), false);
    assert.equal(previewNeedsTextContent("/a/doc.pdf"), false);
  });

  it("fetches for text, markdown, html, and extensionless files", () => {
    assert.equal(previewNeedsTextContent("/a/notes.md"), true);
    assert.equal(previewNeedsTextContent("/a/index.html"), true);
    assert.equal(previewNeedsTextContent("/a/Makefile"), true);
  });
});
