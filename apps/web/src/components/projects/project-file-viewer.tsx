import {
  Code2,
  ExternalLink,
  Eye,
  File as FileIcon,
  Loader2,
  Share2,
  Trash2,
  Unlink,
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

function FileSharingActions({
  onShare,
  onStopSharing,
  sharing,
  stoppingSharing,
}: {
  onShare?: () => void;
  onStopSharing?: () => void;
  sharing?: boolean;
  stoppingSharing?: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      {onShare && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onShare}
          disabled={sharing || stoppingSharing}
          aria-label={
            sharing ? t("workspace.sharePreparing") : t("workspace.share")
          }
          title={t("workspace.share")}
        >
          {sharing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Share2 className="h-3.5 w-3.5" />
          )}
        </Button>
      )}
      {onStopSharing && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onStopSharing}
          disabled={sharing || stoppingSharing}
          aria-label={t("workspace.stopSharing")}
          title={t("workspace.stopSharing")}
        >
          {stoppingSharing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Unlink className="h-3.5 w-3.5" />
          )}
        </Button>
      )}
    </>
  );
}





export function FileViewer({
  path,
  query,
  bytesSrc,
  resolveMarkdownHref,
  onClose,
  onDelete,
  onShare,
  onStopSharing,
  sharing,
  stoppingSharing,
  oversize,
}: {
  path: string;
  query: UseQueryResult<FileResponse, unknown>;

  oversize?: boolean;

  bytesSrc?: string;
  resolveMarkdownHref?: (
    href: string,
    currentPath: string,
  ) => string | undefined;
  onClose: () => void;

  onDelete?: () => void;
  onShare?: () => void;
  onStopSharing?: () => void;
  sharing?: boolean;
  stoppingSharing?: boolean;
}) {
  const { t } = useI18n();
  const Icon = iconForFile(path.split("/").pop() ?? "");

  const stat = query.data?.stat;
  const declaredKind = classifyFilePreview(path, stat?.mimeType, {
    platform: "web",
  });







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



  const hasSourceMode =
    kind !== "image" && kind !== "pdf" && kind !== "video";
  const [mode, setMode] = useState<ViewerMode>(hasPreview ? "preview" : "source");


  const [failedImagePath, setFailedImagePath] = useState<string | null>(null);
  const imagePreviewFailed = kind === "image" && failedImagePath === path;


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
        <FileSharingActions
          onShare={onShare}
          onStopSharing={onStopSharing}
          sharing={sharing}
          stoppingSharing={stoppingSharing}
        />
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




        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-file-preview p-4">
          <img
            src={bytesSrc}
            alt={path}
            onError={() => setFailedImagePath(path)}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      ) : showPreview && kind === "pdf" && bytesSrc ? (


        <iframe
          key={path}
          title={path}
          src={bytesSrc}
          className="min-h-0 flex-1 border-0 bg-file-preview"
        />
      ) : showPreview && kind === "video" && bytesSrc ? (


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


function SourcePane({ content }: { content: string }) {
  const preRef = useRef<HTMLPreElement>(null);
  function handleKeyDown(e: React.KeyboardEvent<HTMLPreElement>) {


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




      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="min-h-0 flex-1 overflow-auto bg-background px-4 py-3 font-mono text-xs leading-relaxed outline-none"
    >
      {content}
    </pre>
  );
}
