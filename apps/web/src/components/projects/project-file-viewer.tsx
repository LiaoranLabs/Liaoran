import {
  Code2,
  ExternalLink,
  Eye,
  File as FileIcon,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import {
  useDeleteProjectFile,
  useProjectFile,
} from "@/hooks/use-project-files";
import type { ProjectFileEntry } from "@/hooks/use-project-files";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  formatSize,
  iconForFile,
} from "@/components/projects/project-file-tree";

type ViewerMode = "preview" | "source";
type PreviewKind = "html" | "markdown" | "image" | "pdf" | "text" | "none";

interface FileResponse {
  path: string;
  content: string | null;
  stat: ProjectFileEntry;
}

const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "svg",
  // iOS camera roll default. Safari renders it natively in <img>;
  // Chrome/Firefox don't, so we classify it as image and let the
  // browser surface the broken-image fallback rather than treating it
  // as binary.
  "heic",
  "heif",
]);

// Path/mime hints that mean "render this as readable text". The cloud
// returns UTF-8 decoded `content` for anything readFile() didn't drop —
// some binary files decode without error and produce garbage replacement
// chars (乱码). Gating on a known-text signal avoids that footgun.
const TEXT_EXTS = new Set([
  "txt", "log", "json", "jsonc", "json5", "yaml", "yml", "toml", "ini", "conf",
  "csv", "tsv", "xml", "rst",
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "rb", "go", "rs", "java",
  "c", "cpp", "h", "hpp", "cs", "swift", "kt",
  "sh", "bash", "zsh", "fish", "ps1", "bat",
  "css", "scss", "sass", "less",
  "sql", "graphql", "proto", "lua", "vim", "el",
  "dockerfile", "makefile", "gitignore", "env",
  // Beancount + similar plain-text domain formats — agents drop these
  // into project workspaces frequently.
  "beancount", "ledger", "diff", "patch",
]);

function isLikelyText(mimeType: string | undefined, path: string): boolean {
  if (mimeType?.startsWith("text/")) return true;
  if (mimeType?.includes("json")) return true;
  if (mimeType?.includes("xml")) return true;
  if (mimeType?.includes("yaml")) return true;
  if (mimeType?.includes("javascript")) return true;
  if (mimeType === "application/sql") return true;
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ext.length > 0 && TEXT_EXTS.has(ext);
}

function previewKind(path: string, mimeType?: string): PreviewKind {
  if (mimeType?.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "pdf";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "md" || ext === "mdx" || ext === "markdown") return "markdown";
  if (ext === "pdf") return "pdf";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (isLikelyText(mimeType, path)) return "text";
  return "none";
}

// Inline file viewer. HTML files default to a rendered iframe preview
// with a Source toggle; everything else just renders the raw text.
// Generic over the data source — pass any React Query result that
// resolves to FileResponse (see `useProjectFile`, `useAgentTaskFile`).
export function FileViewer({
  path,
  query,
  bytesSrc,
  onClose,
  onDelete,
}: {
  path: string;
  query: UseQueryResult<FileResponse, unknown>;
  /**
   * URL that streams the file's raw bytes (cookie-auth). Required for
   * image / video / pdf preview where the text-content JSON endpoint
   * can't round-trip the data. Wrappers compute this from their own
   * (projectId | agentTaskId) + path.
   */
  bytesSrc?: string;
  onClose: () => void;
  /**
   * Called when the user confirms the delete affordance. Parent
   * (wrapper) owns the mutation + cache invalidation. Omit to hide
   * the delete button entirely.
   */
  onDelete?: () => void;
}) {
  const { t } = useI18n();
  const Icon = iconForFile(path.split("/").pop() ?? "");

  const stat = query.data?.stat;
  const kind = previewKind(path, stat?.mimeType);
  const hasPreview = kind !== "none";
  // Source toggle is only meaningful when the source itself is
  // text-decodable. Image source view would dump base64 / binary noise.
  // PDFs and images don't have a meaningful "source" view — their
  // bytes are binary noise as text. Source toggle is hidden in both.
  const hasSourceMode = kind !== "image" && kind !== "pdf";
  const [mode, setMode] = useState<ViewerMode>(hasPreview ? "preview" : "source");
  // Reset mode when switching files so opening an HTML after a .ts
  // doesn't leave us stuck in source view (and vice versa).
  useEffect(() => {
    setMode(previewKind(path, stat?.mimeType) !== "none" ? "preview" : "source");
  }, [path, stat?.mimeType]);

  const content = query.data?.content ?? "";
  const showPreview = hasPreview && mode === "preview";

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card/30 px-4 py-2 text-xs">
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-foreground">
          {path}
        </span>
        {hasPreview && hasSourceMode && (
          <div className="inline-flex shrink-0 overflow-hidden rounded border border-border">
            <button
              type="button"
              onClick={() => setMode("preview")}
              aria-pressed={mode === "preview"}
              className={cn(
                "inline-flex items-center gap-1 px-2 py-0.5 text-[11px] transition-colors",
                mode === "preview"
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Eye className="h-3 w-3" />
              {t("projectFiles.preview")}
            </button>
            <button
              type="button"
              onClick={() => setMode("source")}
              aria-pressed={mode === "source"}
              className={cn(
                "inline-flex items-center gap-1 border-l border-border px-2 py-0.5 text-[11px] transition-colors",
                mode === "source"
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Code2 className="h-3 w-3" />
              {t("projectFiles.source")}
            </button>
          </div>
        )}
        <span className="shrink-0 text-muted-foreground">
          {formatSize(query.data?.stat.size ?? 0)}
        </span>
        {onDelete && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onDelete}
            aria-label={t("projectFiles.delete")}
            title={t("projectFiles.delete")}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onClose}
          aria-label={t("common.cancel")}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      {query.isLoading ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
          {t("common.loading")}
        </div>
      ) : query.isError ? (
        <div className="flex flex-1 items-center justify-center text-sm text-destructive">
          {t("projectFiles.loadError")}
        </div>
      ) : showPreview && kind === "html" ? (
        // `srcDoc` inlines the HTML so we don't need a network round-
        // trip. `sandbox="allow-scripts"` lets the page run JS but
        // intentionally omits `allow-same-origin` — agent-authored HTML
        // shouldn't reach into our origin's cookies, storage, or DOM.
        // No `allow-forms` either; previews are read-only.
        <iframe
          key={path}
          title={path}
          srcDoc={content}
          sandbox="allow-scripts allow-popups"
          className="min-h-0 flex-1 border-0 bg-white"
        />
      ) : showPreview && kind === "markdown" ? (
        <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
          <MarkdownViewer content={content} />
        </div>
      ) : showPreview && kind === "image" && bytesSrc ? (
        // Cookie-auth GET to /file/bytes streams the raw image with
        // the right Content-Type; the browser handles decoding.
        // object-contain so portrait + landscape both fit; the
        // checker-style bg helps spot transparent PNGs.
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-zinc-900 p-4">
          <img
            src={bytesSrc}
            alt={path}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      ) : showPreview && kind === "pdf" && bytesSrc ? (
        // Browsers render PDFs natively via <iframe>. Cookie-auth
        // works because the iframe shares our origin's session.
        <iframe
          key={path}
          title={path}
          src={bytesSrc}
          className="min-h-0 flex-1 border-0 bg-zinc-900"
        />
      ) : kind === "none" ? (
        // Unsupported file type. We deliberately don't render
        // `content` here — the cloud's /file route returns UTF-8
        // decoded bytes, and binary files that happen to decode
        // without throwing produce replacement-char garbage (乱码).
        // No auto-download either: the OS-level handler is exposed
        // via the explicit "Open in new tab" link; clicking it
        // navigates rather than downloading, so the browser picks
        // its inline viewer when it has one and otherwise prompts.
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-8 text-center">
          <FileIcon className="h-10 w-10 text-muted-foreground/60" />
          <div>
            <p className="text-sm font-medium text-foreground">
              {t("projectFiles.unsupportedTitle")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("projectFiles.unsupportedHint")}
            </p>
          </div>
          {bytesSrc && (
            <a
              href={bytesSrc}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-accent/40"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t("projectFiles.openExternally")}
            </a>
          )}
        </div>
      ) : (
        <pre className="min-h-0 flex-1 overflow-auto bg-background px-4 py-3 font-mono text-xs leading-relaxed">
          {content}
        </pre>
      )}
    </div>
  );
}

// Project-scoped convenience wrapper — preserves existing callers.
export function ProjectFileViewer({
  projectId,
  path,
  onClose,
}: {
  projectId: string;
  path: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const query = useProjectFile(projectId, path);
  const del = useDeleteProjectFile();
  function handleDelete() {
    if (del.isPending) return;
    if (!window.confirm(t("projectFiles.deleteConfirm"))) return;
    del.mutate({ projectId, path }, { onSuccess: onClose });
  }
  const bytesSrc = `/api/projects/${projectId}/file/bytes?path=${encodeURIComponent(path)}`;
  return (
    <FileViewer
      path={path}
      query={query}
      bytesSrc={bytesSrc}
      onClose={onClose}
      onDelete={handleDelete}
    />
  );
}
