import { describe, expect, it } from "vitest";

import {
  attachmentImageBytesUrl,
  resolveAttachmentImagePreviewPath,
  resolveAttachmentWorkspacePath,
} from "./task-attachment-preview";

describe("task attachment image previews", () => {
  it("prefers the canonical workspace path encoded in the attachment URI", () => {
    const attachment = {
      path: "/uploads/legacy-name.png",
      uri: "/workspace?source=task&path=%2FProjects%2FAlpha%2Fhero%20image.png",
    };

    expect(resolveAttachmentWorkspacePath(attachment)).toBe(
      "/Projects/Alpha/hero image.png",
    );
    expect(resolveAttachmentImagePreviewPath(attachment)).toBe(
      "/Projects/Alpha/hero image.png",
    );
  });

  it("uses MIME metadata for extensionless workspace images", () => {
    expect(
      resolveAttachmentImagePreviewPath({
        mimeType: "image/png",
        path: "/Uploads/screenshot",
      }),
    ).toBe("/Uploads/screenshot");
  });

  it("supports web-native SVG previews and legacy extension fallback", () => {
    expect(
      resolveAttachmentImagePreviewPath({ path: "/Assets/diagram.svg" }),
    ).toBe("/Assets/diagram.svg");
    expect(
      resolveAttachmentImagePreviewPath({ path: "/Assets/photo.WEBP" }),
    ).toBe("/Assets/photo.WEBP");
  });

  it("does not inline non-images or external attachment links", () => {
    expect(
      resolveAttachmentImagePreviewPath({ path: "/Documents/spec.pdf" }),
    ).toBeNull();
    expect(
      resolveAttachmentImagePreviewPath({
        uri: "https://example.com/tracking-pixel.png",
      }),
    ).toBeNull();
  });

  it("falls back safely from malformed deep links and rejects relative paths", () => {
    expect(
      resolveAttachmentImagePreviewPath({
        path: "/Uploads/fallback.png",
        uri: "/workspace?path=%E0%A4%A",
      }),
    ).toBe("/Uploads/fallback.png");
    expect(
      resolveAttachmentImagePreviewPath({ path: "Uploads/relative.png" }),
    ).toBeNull();
  });

  it("encodes workspace paths for the protected bytes endpoint", () => {
    expect(attachmentImageBytesUrl("/Projects/A #1/hero image.png")).toBe(
      "/api/workspace/file/bytes?path=%2FProjects%2FA%20%231%2Fhero%20image.png",
    );
    expect(
      attachmentImageBytesUrl(
        "/Projects/A #1/hero image.png",
        "2026-07-16T02:55:00.000Z",
      ),
    ).toBe(
      "/api/workspace/file/bytes?path=%2FProjects%2FA%20%231%2Fhero%20image.png&v=2026-07-16T02%3A55%3A00.000Z",
    );
  });
});
