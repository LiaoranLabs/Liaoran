/** Raster image extensions with the canonical MIME type the preview
 * byte routes serve for them. Single source of truth shared with
 * preview-mime.ts so classification and Content-Type can't drift. */
export const IMAGE_EXT_MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  heic: "image/heic",
  heif: "image/heif",
};

const COMMON_IMAGE_EXTS = new Set(Object.keys(IMAGE_EXT_MIME));

const TEXT_EXTS = new Set([
  "txt", "log", "json", "jsonc", "json5", "yaml", "yml", "toml", "ini", "conf",
  "csv", "tsv", "xml", "rst",
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "rb", "go", "rs", "java",
  "c", "cpp", "h", "hpp", "cs", "swift", "kt",
  "sh", "bash", "zsh", "fish", "ps1", "bat",
  "css", "scss", "sass", "less",
  "sql", "graphql", "proto", "lua", "vim", "el",
  "dockerfile", "makefile", "gitignore", "env",
  "beancount", "ledger", "diff", "patch",
]);

const MARKDOWN_EXTS = new Set(["md", "markdown", "mdx"]);

/** Video extensions the preview byte routes serve with a video/* MIME
 * (see preview-mime.ts) — browsers and native players stream these. */
const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "m4v"]);

export type FilePreviewKind =
  | "html"
  | "markdown"
  | "image"
  | "svg"
  | "pdf"
  | "video"
  | "text"
  | "unsupported";

export type FilePreviewPlatform = "mobile" | "web";

// `platform` is required because SVG has no safe cross-platform
// default: browsers render it through <img>, React Native needs the
// XML-backed renderer.
export interface FilePreviewOptions {
  platform: FilePreviewPlatform;
}

export function filePreviewExt(path: string): string {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  if (dot === -1 || dot === name.length - 1) return "";
  if (dot === 0 && name.indexOf(".", 1) === -1) {
    return name.slice(1).toLowerCase();
  }
  return name.slice(dot + 1).toLowerCase();
}

export function isLikelyTextPreview(
  mimeType: string | null | undefined,
  path: string,
): boolean {
  if (mimeType?.startsWith("text/")) return true;
  if (mimeType?.includes("json")) return true;
  if (mimeType?.includes("xml")) return true;
  if (mimeType?.includes("yaml")) return true;
  if (mimeType?.includes("javascript")) return true;
  if (mimeType === "application/sql") return true;
  const ext = filePreviewExt(path);
  return ext.length > 0 && TEXT_EXTS.has(ext);
}

/** Media type without parameters, trimmed and lowercased:
 * "IMAGE/SVG+XML; charset=utf-8" → "image/svg+xml". */
export function normalizeMediaType(
  mimeType: string | null | undefined,
): string {
  return mimeType?.split(";", 1)[0].trim().toLowerCase() ?? "";
}

export function classifyFilePreview(
  path: string,
  mimeType: string | null | undefined,
  options: FilePreviewOptions,
): FilePreviewKind {
  const ext = filePreviewExt(path);
  const mediaType = normalizeMediaType(mimeType);
  // Browsers decode SVG through the normal image pipeline. React Native's
  // Image does not, so native viewers need the XML-backed SVG renderer.
  const svgKind: FilePreviewKind =
    options.platform === "web" ? "image" : "svg";
  if (mediaType === "image/svg+xml") return svgKind;
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType.startsWith("video/")) return "video";
  if (ext === "svg") return svgKind;
  if (mediaType === "application/pdf") return "pdf";

  if (ext === "html" || ext === "htm") return "html";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (ext === "pdf") return "pdf";
  if (COMMON_IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (isLikelyTextPreview(mimeType, path)) return "text";
  return "unsupported";
}

/** Above this, viewers skip the text-content fetch entirely and offer
 * download only — no point buffering a huge artifact twice for a
 * preview pane. */
export const FILE_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;

/** Whether previewing this path needs the text-content endpoint at
 * all. Image/PDF/video previews stream from the bytes route — fetching
 * the UTF-8-decoded content for them is pure waste. */
export function previewNeedsTextContent(
  path: string,
  options: FilePreviewOptions,
): boolean {
  const kind = classifyFilePreview(path, undefined, options);
  return kind !== "image" && kind !== "pdf" && kind !== "video";
}

/**
 * Content sniff for extensionless / unknown files. The /file routes
 * return UTF-8-decoded bytes: binary content arrives riddled with
 * U+FFFD replacement chars (and NULs), real text has neither. Only
 * the head is sampled so a huge log costs nothing extra.
 */
export function looksLikeTextContent(content: string): boolean {
  if (content.length === 0) return true;
  const sample = content.slice(0, 4096);
  let control = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if (code === 0xfffd || code === 0) return false;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) control++;
  }
  // A stray escape sequence is fine; a stream of control bytes isn't.
  return control / sample.length < 0.01;
}

const ANCHOR_FIX_SCRIPT = `
<script>
(function () {
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href^="#"]');
    if (!a) return;
    var href = a.getAttribute('href');
    if (!href || href === '#') return;
    e.preventDefault();
    var id = decodeURIComponent(href.slice(1));
    var target =
      document.getElementById(id) ||
      document.querySelector('a[name="' + id.replace(/"/g, '\\\\"') + '"]');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, true);
})();
</script>`;

export function patchHtmlAnchors(html: string): string {
  const m = html.match(/<\/body\s*>/i);
  if (m && typeof m.index === "number") {
    return html.slice(0, m.index) + ANCHOR_FIX_SCRIPT + html.slice(m.index);
  }
  return html + ANCHOR_FIX_SCRIPT;
}
