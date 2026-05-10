import { Code2, Eye, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useProjectFile } from "@/hooks/use-project-files";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  formatSize,
  iconForFile,
} from "@/components/projects/project-file-tree";

type ViewerMode = "preview" | "source";

function isHtmlPath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ext === "html" || ext === "htm";
}

// Inline file viewer rendered inside the project detail's main area
// when the URL carries `?file=<path>`. HTML files default to a
// rendered iframe preview with a Source toggle; everything else just
// renders the raw text.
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
  const fileQuery = useProjectFile(projectId, path);
  const Icon = iconForFile(path.split("/").pop() ?? "");

  const isHtml = isHtmlPath(path);
  const [mode, setMode] = useState<ViewerMode>(isHtml ? "preview" : "source");
  // Reset mode when switching files so opening an HTML after a .ts
  // doesn't leave us stuck in source view (and vice versa).
  useEffect(() => {
    setMode(isHtmlPath(path) ? "preview" : "source");
  }, [path]);

  const content = fileQuery.data?.content ?? "";
  const showPreview = isHtml && mode === "preview";

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card/30 px-4 py-2 text-xs">
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-foreground">
          {path}
        </span>
        {isHtml && (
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
          {formatSize(fileQuery.data?.stat.size ?? 0)}
        </span>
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
      {fileQuery.isLoading ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
          {t("common.loading")}
        </div>
      ) : fileQuery.isError ? (
        <div className="flex flex-1 items-center justify-center text-sm text-destructive">
          {t("projectFiles.loadError")}
        </div>
      ) : showPreview ? (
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
      ) : (
        <pre className="min-h-0 flex-1 overflow-auto bg-background px-4 py-3 font-mono text-xs leading-relaxed">
          {content}
        </pre>
      )}
    </div>
  );
}
