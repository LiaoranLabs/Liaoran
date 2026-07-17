import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveFilePreviewMimeType } from "./preview-mime.ts";

describe("resolveFilePreviewMimeType", () => {
  it("canonicalizes weak stored MIME hints for SVG previews", () => {
    assert.equal(
      resolveFilePreviewMimeType("/icons/logo.svg", "text/plain"),
      "image/svg+xml",
    );
    assert.equal(
      resolveFilePreviewMimeType(
        "/icons/logo.SVG",
        "application/octet-stream",
      ),
      "image/svg+xml",
    );
    assert.equal(
      resolveFilePreviewMimeType("/icons/logo.svg", "text/xml; charset=utf-8"),
      "image/svg+xml",
    );
  });

  it("uses known extensions when MIME metadata is absent or generic", () => {
    assert.equal(resolveFilePreviewMimeType("/a/photo.png", null), "image/png");
    assert.equal(
      resolveFilePreviewMimeType("/a/document.pdf", "text/plain; charset=utf-8"),
      "application/pdf",
    );
  });

  it("preserves specific stored MIME metadata and opaque fallbacks", () => {
    assert.equal(
      resolveFilePreviewMimeType("/a/photo.jpg", "image/avif"),
      "image/avif",
    );
    assert.equal(
      resolveFilePreviewMimeType("/a/archive.bin", undefined),
      "application/octet-stream",
    );
  });
});
