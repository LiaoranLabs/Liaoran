import { describe, expect, it } from "vitest";
import { workspaceSharePreviewHeaders } from "../src/lib/workspace-share-preview";

describe("workspaceSharePreviewHeaders", () => {
  it("previews browser-safe formats with canonical MIME types", () => {
    expect(
      workspaceSharePreviewHeaders(
        "/Reports/report.pdf",
        "application/octet-stream",
        4,
      ).headers,
    ).toEqual({
      "Content-Disposition":
        `inline; filename="report.pdf"; filename*=UTF-8''report.pdf`,
      "Content-Type": "application/pdf",
    });
    expect(
      workspaceSharePreviewHeaders("/photo.png", "text/html", 4).headers,
    ).toEqual({
      "Content-Disposition":
        `inline; filename="photo.png"; filename*=UTF-8''photo.png`,
      "Content-Type": "image/png",
    });
  });

  it("renders HTML by extension without trusting stored MIME metadata", () => {
    expect(
      workspaceSharePreviewHeaders("/page.html", "text/plain", 4).headers,
    ).toMatchObject({
      "Content-Disposition": expect.stringMatching(/^inline;/),
      "Content-Type": "text/html; charset=utf-8",
    });
    expect(
      workspaceSharePreviewHeaders("/PAGE.HTM", "text/plain", 4).headers,
    ).toMatchObject({
      "Content-Disposition": expect.stringMatching(/^inline;/),
      "Content-Type": "text/html; charset=utf-8",
    });
    expect(
      workspaceSharePreviewHeaders(
        "/large.html",
        "text/plain",
        5 * 1024 * 1024 + 1,
      ).headers,
    ).toMatchObject({
      "Content-Disposition": expect.stringMatching(/^attachment;/),
      "Content-Type": "application/octet-stream",
    });
  });

  it("renders SVG and source files as inert text", () => {
    for (const [path, mimeType] of [
      ["/drawing.svg", "image/svg+xml"],
      ["/script.js", "application/javascript"],
    ] as const) {
      expect(workspaceSharePreviewHeaders(path, mimeType, 4).headers).toMatchObject({
        "Content-Disposition": expect.stringMatching(/^inline;/),
        "Content-Type": "text/plain; charset=utf-8",
      });
    }
  });

  it("downloads unknown files instead of trusting active stored MIME types", () => {
    for (const mimeType of ["text/html", "image/svg+xml"]) {
      expect(
        workspaceSharePreviewHeaders("/payload.bin", mimeType, 4).headers,
      ).toEqual({
        "Content-Disposition":
          `attachment; filename="payload.bin"; filename*=UTF-8''payload.bin`,
        "Content-Type": "application/octet-stream",
      });
    }
  });

  it("downloads oversized text instead of rendering it in the browser", () => {
    expect(
      workspaceSharePreviewHeaders(
        "/large.log",
        "text/plain",
        5 * 1024 * 1024 + 1,
      ).headers,
    ).toMatchObject({
      "Content-Disposition": expect.stringMatching(/^attachment;/),
      "Content-Type": "application/octet-stream",
    });
  });
});
