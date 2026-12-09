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

export const INLINE_MEDIA_EXT_MIME: Readonly<Record<string, string>> = {
  ...IMAGE_EXT_MIME,
  pdf: "application/pdf",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  m4v: "video/x-m4v",
};

const COMMON_IMAGE_EXTS = new Set(Object.keys(IMAGE_EXT_MIME));

const TEXT_EXTS = new Set([
  "txt",
  "log",
  "json",
  "jsonc",
  "json5",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "csv",
  "tsv",
  "xml",
  "rst",
  "js",
  "jsx",
  "ts",
  "tsx",
  "mjs",
  "cjs",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "swift",
  "kt",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "bat",
  "css",
  "scss",
  "sass",
  "less",
  "sql",
  "graphql",
  "proto",
  "lua",
  "vim",
  "el",
  "dockerfile",
  "makefile",
  "gitignore",
  "env",
  "beancount",
  "ledger",
  "diff",
  "patch",
]);

const MARKDOWN_EXTS = new Set(["md", "markdown", "mdx"]);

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

  const svgKind: FilePreviewKind = options.platform === "web" ? "image" : "svg";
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

export const FILE_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;
export const HTML_PREVIEW_SANDBOX =
  "allow-scripts allow-popups allow-popups-to-escape-sandbox";

export function previewNeedsTextContent(
  path: string,
  options: FilePreviewOptions,
): boolean {
  const kind = classifyFilePreview(path, undefined, options);
  return kind !== "image" && kind !== "pdf" && kind !== "video";
}

export function looksLikeTextContent(content: string): boolean {
  if (content.length === 0) return true;
  const sample = content.slice(0, 4096);
  let control = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if (code === 0xfffd || code === 0) return false;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) control++;
  }

  return control / sample.length < 0.01;
}

const PREVIEW_LINK_SCRIPT = `
<script>
(function () {
  document.addEventListener('click', function (e) {
    var link = e.target && e.target.closest && e.target.closest('a[href], area[href]');
    if (!link) return;
    var href = link.getAttribute('href').trim();
    var protocolRelative = href.startsWith('//');
    if (protocolRelative || /^https?:/i.test(href)) {
      if (protocolRelative && !/^https?:/i.test(document.baseURI)) {
        link.setAttribute('href', 'https:' + href);
      }
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      return;
    }
    if (!href.startsWith('#') || href === '#') return;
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
    return html.slice(0, m.index) + PREVIEW_LINK_SCRIPT + html.slice(m.index);
  }
  return html + PREVIEW_LINK_SCRIPT;
}
