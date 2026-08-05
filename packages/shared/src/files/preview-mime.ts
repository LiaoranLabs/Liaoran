import {
  filePreviewExt,
  IMAGE_EXT_MIME,
  normalizeMediaType,
} from "./file-preview.ts";

const PREVIEW_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ...IMAGE_EXT_MIME,
  svg: "image/svg+xml",
  pdf: "application/pdf",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  m4v: "video/x-m4v",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json; charset=utf-8",
};

const WEAK_STORED_MIME_TYPES = new Set([
  "application/octet-stream",
  "binary/octet-stream",
  "text/plain",
]);

/**
 * Picks the HTTP Content-Type used by file preview byte routes. Writers often
 * persist text/plain (or no useful MIME at all), so known preview extensions
 * replace those weak hints. In particular, an SVG written as text still needs
 * image/svg+xml for browsers to load it through <img>.
 *
 * This is representation metadata, not content validation: extensions can be
 * spoofed and callers must continue to render user files in a safe context.
 */
export function resolveFilePreviewMimeType(
  path: string,
  storedMimeType: string | null | undefined,
): string {
  const stored = storedMimeType?.trim() ?? "";
  const mediaType = normalizeMediaType(stored);
  const ext = filePreviewExt(path);
  const extensionMime = PREVIEW_MIME_BY_EXT[ext];
  const isGenericSvgMime =
    ext === "svg" &&
    (mediaType === "application/xml" || mediaType === "text/xml");

  if (
    extensionMime &&
    (!mediaType || WEAK_STORED_MIME_TYPES.has(mediaType) || isGenericSvgMime)
  ) {
    return extensionMime;
  }
  return stored || "application/octet-stream";
}
