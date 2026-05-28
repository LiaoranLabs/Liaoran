import {
  File,
  FileCode,
  FileJson,
  FileText,
  Image as ImageIcon,
  type LucideIcon,
} from "lucide-react";

export function iconForFile(name: string): LucideIcon {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (
    [
      "ts",
      "tsx",
      "js",
      "jsx",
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
      "html",
      "htm",
      "css",
      "scss",
      "sass",
      "vue",
      "svelte",
      "sh",
      "bash",
      "zsh",
    ].includes(ext)
  )
    return FileCode;
  if (["json", "yaml", "yml", "toml", "xml"].includes(ext)) return FileJson;
  if (["md", "mdx", "txt", "rst", "log"].includes(ext)) return FileText;
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "bmp"].includes(ext))
    return ImageIcon;
  return File;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
