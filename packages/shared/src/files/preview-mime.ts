import {
  filePreviewExt,
  INLINE_MEDIA_EXT_MIME,
  normalizeMediaType,
} from "./file-preview.ts";

const PREVIEW_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ...INLINE_MEDIA_EXT_MIME,
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json; charset=utf-8",
};

const WEAK_STORED_MIME_TYPES = new Set([
  "application/octet-stream",
  "binary/octet-stream",
  "text/plain",
]);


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
