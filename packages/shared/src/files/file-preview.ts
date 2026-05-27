const COMMON_IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "heic",
  "heif",
]);

const WEB_IMAGE_EXTS = new Set([...COMMON_IMAGE_EXTS, "svg"]);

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

export type FilePreviewKind =
  | "html"
  | "markdown"
  | "image"
  | "pdf"
  | "text"
  | "unsupported";

export type FilePreviewPlatform = "mobile" | "web";

export interface FilePreviewOptions {
  platform?: FilePreviewPlatform;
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

export function isMarkdownPreviewPath(path: string): boolean {
  return MARKDOWN_EXTS.has(filePreviewExt(path));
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

export function classifyFilePreview(
  path: string,
  mimeType: string | null | undefined,
  options: FilePreviewOptions = {},
): FilePreviewKind {
  if (mimeType?.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "pdf";

  const ext = filePreviewExt(path);
  const imageExts =
    options.platform === "web" ? WEB_IMAGE_EXTS : COMMON_IMAGE_EXTS;
  if (ext === "html" || ext === "htm") return "html";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (ext === "pdf") return "pdf";
  if (imageExts.has(ext)) return "image";
  if (isLikelyTextPreview(mimeType, path)) return "text";
  return "unsupported";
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
