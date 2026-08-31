import {
  classifyFilePreview,
  FILE_PREVIEW_MAX_BYTES,
  filePreviewExt,
  INLINE_MEDIA_EXT_MIME,
  normalizeMediaType,
} from "@liaoran/shared/files/file-preview";
import {
  attachmentDispositionFor,
  inlineDispositionFor,
} from "./content-disposition";

const SAFE_INLINE_MEDIA_TYPES = new Set(Object.values(INLINE_MEDIA_EXT_MIME));

export interface WorkspaceSharePreview {
  headers: Record<"Content-Disposition" | "Content-Type", string>;
  html: boolean;
}

function filenameFor(path: string): string {
  return path.split("/").pop() || "file";
}

function inlinePreview(
  path: string,
  mimeType: string,
  html = false,
): WorkspaceSharePreview {
  return {
    headers: {
      "Content-Disposition": inlineDispositionFor(filenameFor(path)),
      "Content-Type": mimeType,
    },
    html,
  };
}

function attachmentPreview(path: string): WorkspaceSharePreview {
  return {
    headers: {
      "Content-Disposition": attachmentDispositionFor(filenameFor(path)),
      "Content-Type": "application/octet-stream",
    },
    html: false,
  };
}

export function workspaceSharePreviewHeaders(
  path: string,
  storedMimeType: string | null | undefined,
  fileSize: number,
): WorkspaceSharePreview {
  const extension = filePreviewExt(path);
  const pathKind = classifyFilePreview(path, null, { platform: "web" });
  const inlineCapped = (mimeType: string, html = false) =>
    fileSize > FILE_PREVIEW_MAX_BYTES
      ? attachmentPreview(path)
      : inlinePreview(path, mimeType, html);

  // HTML is enabled only by a recognized extension and must remain paired
  // with the public route's sandboxed CSP. SVG and source files stay inert.
  if (pathKind === "html") {
    return inlineCapped("text/html; charset=utf-8", true);
  }
  if (extension === "svg" || pathKind === "markdown" || pathKind === "text") {
    return inlineCapped("text/plain; charset=utf-8");
  }

  const extensionMimeType = INLINE_MEDIA_EXT_MIME[extension];
  if (extensionMimeType) return inlinePreview(path, extensionMimeType);

  const mediaType = normalizeMediaType(storedMimeType);
  if (SAFE_INLINE_MEDIA_TYPES.has(mediaType)) {
    return inlinePreview(path, mediaType);
  }
  if (mediaType === "text/plain") {
    return inlineCapped("text/plain; charset=utf-8");
  }

  return attachmentPreview(path);
}
