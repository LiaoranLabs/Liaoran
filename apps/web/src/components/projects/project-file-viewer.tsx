import {
  Code2,
  ExternalLink,
  Eye,
  File as FileIcon,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  classifyFilePreview,
  looksLikeTextContent,
  patchHtmlAnchors,
  type FilePreviewKind,
} from "@liaoran/shared/files/file-preview";
import { Button } from "@/components/ui/button";
import { MarkdownViewer } from "@/components/ui/markdown-viewer";
import type { ProjectFileEntry } from "@/hooks/use-project-files";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  formatSize,
  iconForFile,
} from "@/components/projects/project-file-tree.helpers";

type ViewerMode = "preview" | "source";

interface FileResponse {
  path: string;
  content: string | null;
  stat: ProjectFileEntry;
}

// Inline file viewer. HTML files default to a rendered iframe preview
// with a Source toggle; everything else just renders the raw text.
// Generic over the data source: pass any React Query result that resolves to
// FileResponse.
export function FileViewer({
  path,
  query,
  bytesSrc,
  resolveMarkdownHref,
  onClose,
  onDelete,
  oversize,
}: {
  path: string;
  query: UseQueryResult<FileResponse, unknown>;
  /**
   * File exceeds the preview size cap — the caller skipped the
   * content fetch; render the download-only panel.
   */
  oversize?: boolean;
  /**
   * URL that streams the file's raw bytes (cookie-auth). Required for
   * image / video / pdf preview where the text-content JSON endpoint
   * can't round-trip the data. Wrappers compute this from their own
   * the caller's file identity + path.
   */
  bytesSrc?: string;
  resolveMarkdownHref?: (
    href: string,
    currentPath: string,
  ) => string | undefined;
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
  const declaredKind = classifyFilePreview(path, stat?.mimeType, {
    platform: "web",
  });
  // Extensionless / unknown-type files: sniff the already-fetched
  // content — plain text renders as source instead of the
  // "unsupported" panel. Binary stays unsupported (its UTF-8 decode
  // is replacement-char garbage, which the sniff rejects). Oversize
  // files skipped the fetch entirely → download-only panel — except
  // bytes-route kinds (image/pdf/video), which stream regardless of
  // size and never needed the text content.
  const streamsFromBytesRoute =
    declaredKind === "image" ||
    declaredKind === "pdf" ||
    declaredKind === "video";
  const kind: FilePreviewKind =
    oversize && !streamsFromBytesRoute
      ? "unsupported"
      : declaredKind === "unsupported" &&
          typeof query.data?.content === "string" &&
          looksLikeTextContent(query.data.content)
        ? "text"
        : declaredKind;
  const hasPreview = kind !== "unsupported";
  // Source toggle is only meaningful when the source itself is
  // text-decodable. Images, PDFs, and videos don't have a meaningful
  // "source" view — their bytes are binary noise as text.
  const hasSourceMode =
    kind !== "image" && kind !== "pdf" && kind !== "video";
  const [mode, setMode] = useState<ViewerMode>(hasPreview ? "preview" : "source");
  // Stored-path comparison (not a boolean) so switching files
  // implicitly clears a previous file's decode failure.
  const [failedImagePath, setFailedImagePath] = useState<string | null>(null);
  const imagePreviewFailed = kind === "image" && failedImagePath === path;
  // Reset mode when switching files so opening an HTML after a .ts
  // doesn't leave us stuck in source view (and vice versa).
  useEffect(() => {
    setMode(
      classifyFilePreview(path, stat?.mimeType, { platform: "web" }) !==
        "unsupported"
        ? "preview"
        : "source",
    );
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
        //
        // `patchHtmlAnchors` injects a small click handler so
        // `<a href="#section">` links scroll within the iframe
        // instead of getting tangled with the parent SPA's router /
        // Chrome's `about:srcdoc#…` reload behavior.
        <iframe
          key={path}
          title={path}
          srcDoc={patchHtmlAnchors(content)}
          sandbox="allow-scripts allow-popups"
          className="min-h-0 flex-1 border-0 bg-html-preview"
        />
      ) : showPreview && kind === "markdown" ? (
        <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
          <MarkdownViewer
            content={content}
            resolveHref={
              resolveMarkdownHref
                ? (href) => resolveMarkdownHref(href, path)
                : undefined
            }
          />
        </div>
      ) : showPreview &&
        kind === "image" &&
        bytesSrc &&
        !imagePreviewFailed ? (
        // Cookie-auth GET to /file/bytes streams the raw image with
        // the right Content-Type; the browser handles decoding.
        // object-contain so portrait + landscape both fit; the
        // checker-style bg helps spot transparent PNGs.
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-file-preview p-4">
          <img
            src={bytesSrc}
            alt={path}
            onError={() => setFailedImagePath(path)}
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
          className="min-h-0 flex-1 border-0 bg-file-preview"
        />
      ) : showPreview && kind === "video" && bytesSrc ? (
        // Same cookie-auth bytes stream as images/PDFs; the browser's
        // native <video> element handles buffering and controls.
        <div className="flex min-h-0 flex-1 items-center justify-center bg-file-preview p-4">
          <video
            key={path}
            src={bytesSrc}
            controls
            playsInline
            className="max-h-full max-w-full"
          />
        </div>
      ) : kind === "unsupported" ||
        (showPreview && (kind === "image" || kind === "video")) ? (
        // A preview-mode image only lands here when bytesSrc is
        // missing or the <img> failed to decode (the image branch
        // above already required both).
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
              {imagePreviewFailed
                ? t("projectFiles.loadError")
                : oversize
                ? t("projectFiles.tooLargeTitle")
                : t("projectFiles.unsupportedTitle")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {oversize
                ? t("projectFiles.tooLargeHint")
                : t("projectFiles.unsupportedHint")}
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
        <SourcePane content={content} />
      )}
    </div>
  );
}

/**
 * The plain-text source view. Pulled into its own component for the
 * ref + key handler: a bare `<pre>` lets Ctrl/Cmd+A bubble up to the
 * document and select the entire SPA. We make the pre focusable and
 * scope Select-All to its own contents when it has focus.
 */
function SourcePane({ content }: { content: string }) {
  const preRef = useRef<HTMLPreElement>(null);
  function handleKeyDown(e: React.KeyboardEvent<HTMLPreElement>) {
    // Cmd+A on macOS, Ctrl+A elsewhere. Ignore when other modifiers
    // are held (e.g., Ctrl+Shift+A is a different binding).
    const isSelectAll =
      (e.metaKey || e.ctrlKey) &&
      !e.shiftKey &&
      !e.altKey &&
      (e.key === "a" || e.key === "A");
    if (!isSelectAll) return;
    const el = preRef.current;
    if (!el) return;
    e.preventDefault();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  }
  return (
    <pre
      ref={preRef}
      // tabIndex makes the pre focusable so clicking inside puts
      // keyboard focus here — onKeyDown then reliably fires on the
      // very next Ctrl/Cmd+A. -1 keeps it out of the tab order so we
      // don't add a stop between the viewer's existing controls.
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="min-h-0 flex-1 overflow-auto bg-background px-4 py-3 font-mono text-xs leading-relaxed outline-none"
    >
      {content}
    </pre>
  );
}
