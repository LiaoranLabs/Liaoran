import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  attachmentImageBytesUrl,
  resolveAttachmentImagePreviewPath,
  resolveAttachmentWorkspacePath,
} from "./task-attachment-preview.ts";

describe("task attachment image previews", () => {
  it("prefers the canonical workspace path encoded in the attachment URI", () => {
    const attachment = {
      path: "/uploads/legacy-name.png",
      uri: "/workspace?source=task&path=%2FProjects%2FAlpha%2Fhero%20image.png",
    };

    assert.equal(
      resolveAttachmentWorkspacePath(attachment),
      "/Projects/Alpha/hero image.png",
    );
    assert.equal(
      resolveAttachmentImagePreviewPath(attachment, "web"),
      "/Projects/Alpha/hero image.png",
    );
  });

  it("uses MIME metadata for extensionless workspace images", () => {
    assert.equal(
      resolveAttachmentImagePreviewPath(
        { mimeType: "image/png", path: "/Uploads/screenshot" },
        "mobile",
      ),
      "/Uploads/screenshot",
    );
  });

  it("keeps legacy extension fallback case-insensitive on both platforms", () => {
    assert.equal(
      resolveAttachmentImagePreviewPath({ path: "/Assets/photo.WEBP" }, "web"),
      "/Assets/photo.WEBP",
    );
    assert.equal(
      resolveAttachmentImagePreviewPath(
        { path: "/Assets/photo.WEBP" },
        "mobile",
      ),
      "/Assets/photo.WEBP",
    );
  });

  it("supports web-native SVG previews", () => {
    assert.equal(
      resolveAttachmentImagePreviewPath({ path: "/Assets/diagram.svg" }, "web"),
      "/Assets/diagram.svg",
    );
    assert.equal(
      resolveAttachmentImagePreviewPath(
        { mimeType: "image/svg+xml", path: "/Assets/diagram" },
        "mobile",
      ),
      null,
    );
  });

  it("does not inline non-images or external attachment links", () => {
    assert.equal(
      resolveAttachmentImagePreviewPath({ path: "/Documents/spec.pdf" }, "web"),
      null,
    );
    assert.equal(
      resolveAttachmentImagePreviewPath(
        { uri: "https://example.com/tracking-pixel.png" },
        "web",
      ),
      null,
    );
  });

  it("falls back safely from malformed deep links and rejects relative paths", () => {
    assert.equal(
      resolveAttachmentImagePreviewPath(
        { path: "/Uploads/fallback.png", uri: "/workspace?path=%E0%A4%A" },
        "web",
      ),
      "/Uploads/fallback.png",
    );
    assert.equal(
      resolveAttachmentImagePreviewPath(
        { path: "Uploads/relative.png" },
        "web",
      ),
      null,
    );
    assert.equal(
      resolveAttachmentWorkspacePath({ path: "relative.png" }),
      null,
    );
  });

  it("encodes workspace paths for the protected bytes endpoint", () => {
    assert.equal(
      attachmentImageBytesUrl("/Projects/A #1/hero image.png"),
      "/api/workspace/file/bytes?path=%2FProjects%2FA%20%231%2Fhero%20image.png",
    );
    assert.equal(
      attachmentImageBytesUrl("/Projects/A #1/hero image.png", {
        version: "2026-07-16T02:55:00.000Z",
      }),
      "/api/workspace/file/bytes?path=%2FProjects%2FA%20%231%2Fhero%20image.png&v=2026-07-16T02%3A55%3A00.000Z",
    );
  });

  it("prefixes the cloud origin for native callers", () => {
    assert.equal(
      attachmentImageBytesUrl("/a.png", {
        baseUrl: "https://cloud.example/",
        version: "1",
      }),
      "https://cloud.example/api/workspace/file/bytes?path=%2Fa.png&v=1",
    );
  });
});
