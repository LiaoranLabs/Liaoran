import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyFilePreview,
  looksLikeTextContent,
  patchHtmlAnchors,
  previewNeedsTextContent,
} from "./file-preview.ts";

describe("file preview classification", () => {
  it("classifies common previewable file types", () => {
    const web = { platform: "web" } as const;
    assert.equal(classifyFilePreview("/notes/plan.md", null, web), "markdown");
    assert.equal(
      classifyFilePreview("/notes/README.MDX", null, web),
      "markdown",
    );
    assert.equal(
      classifyFilePreview("/notes/spec.markdown", null, web),
      "markdown",
    );
    assert.equal(classifyFilePreview("/notes/page.html", null, web), "html");
    assert.equal(classifyFilePreview("/notes/doc.pdf", null, web), "pdf");
    assert.equal(classifyFilePreview("/notes/image.png", null, web), "image");
    assert.equal(classifyFilePreview("/notes/data.json", null, web), "text");
    assert.equal(classifyFilePreview("/notes/.env", null, web), "text");
    assert.equal(
      classifyFilePreview("/notes/archive.zip", null, web),
      "unsupported",
    );
  });

  it("classifies videos by extension and media type on both platforms", () => {
    const web = { platform: "web" } as const;
    const mobile = { platform: "mobile" } as const;
    assert.equal(classifyFilePreview("/clips/demo.mp4", null, web), "video");
    assert.equal(classifyFilePreview("/clips/demo.mov", null, mobile), "video");
    assert.equal(classifyFilePreview("/clips/demo.webm", null, web), "video");
    assert.equal(classifyFilePreview("/clips/demo.m4v", null, mobile), "video");
    assert.equal(
      classifyFilePreview("/clips/recording", "video/mp4", web),
      "video",
    );
    assert.equal(
      classifyFilePreview(
        "/clips/recording",
        "VIDEO/QUICKTIME; foo=bar",
        mobile,
      ),
      "video",
    );
  });

  it("routes SVG through the platform's supported renderer", () => {
    assert.equal(
      classifyFilePreview("/icons/logo.svg", null, { platform: "mobile" }),
      "svg",
    );
    assert.equal(
      classifyFilePreview("/icons/logo.svg", null, { platform: "web" }),
      "image",
    );
    assert.equal(
      classifyFilePreview("/icons/drawing", "image/svg+xml; charset=utf-8", {
        platform: "mobile",
      }),
      "svg",
    );
    assert.equal(
      classifyFilePreview("/icons/drawing", "IMAGE/SVG+XML", {
        platform: "web",
      }),
      "image",
    );
    assert.equal(
      classifyFilePreview("/icons/logo.svg", "text/plain", {
        platform: "web",
      }),
      "image",
    );
    assert.equal(
      classifyFilePreview("/icons/photo.svg", "image/png", {
        platform: "mobile",
      }),
      "image",
    );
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
    assert.equal(
      previewNeedsTextContent("/a/photo.png", { platform: "web" }),
      false,
    );
    assert.equal(
      previewNeedsTextContent("/a/doc.pdf", { platform: "mobile" }),
      false,
    );
    assert.equal(
      previewNeedsTextContent("/a/logo.svg", { platform: "web" }),
      false,
    );
    assert.equal(
      previewNeedsTextContent("/a/clip.mp4", { platform: "web" }),
      false,
    );
    assert.equal(
      previewNeedsTextContent("/a/clip.mov", { platform: "mobile" }),
      false,
    );
  });

  it("fetches for text, markdown, html, and extensionless files", () => {
    assert.equal(
      previewNeedsTextContent("/a/notes.md", { platform: "web" }),
      true,
    );
    assert.equal(
      previewNeedsTextContent("/a/index.html", { platform: "mobile" }),
      true,
    );
    assert.equal(
      previewNeedsTextContent("/a/Makefile", { platform: "web" }),
      true,
    );
    assert.equal(
      previewNeedsTextContent("/a/logo.svg", { platform: "mobile" }),
      true,
    );
  });
});
