import { ChevronRight, FileText, Folder, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  useProjectFile,
  useProjectFiles,
  type ProjectFileEntry,
} from "@/hooks/use-project-files";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Read-only browser for the per-project ProjectWorkspace DO. Lists
// directory contents on the left, opens file contents on the right.
// Writes / deletes are deliberately omitted from this v1 — agents
// populate the workspace through their tools; the UI just shows
// what's there.
export function ProjectFilesPanel({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const [dir, setDir] = useState<string>("/");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const filesQuery = useProjectFiles(projectId, dir);
  const fileQuery = useProjectFile(projectId, selectedPath);

  const segments = dir === "/" ? [] : dir.split("/").filter(Boolean);

  function navigateTo(target: string) {
    setDir(target);
    setSelectedPath(null);
  }

  function openEntry(entry: ProjectFileEntry) {
    if (entry.type === "directory") {
      navigateTo(entry.path);
    } else {
      setSelectedPath(entry.path);
    }
  }

  return (
    <div className="grid h-full grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
      <aside className="min-h-0 overflow-y-auto border-b border-border bg-card/20 lg:border-r lg:border-b-0">
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b border-border bg-card/40 px-4 py-2 text-xs">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-1.5 text-xs"
            onClick={() => navigateTo("/")}
          >
            {t("projectFiles.root")}
          </Button>
          {segments.map((seg, idx) => {
            const target = "/" + segments.slice(0, idx + 1).join("/");
            return (
              <span key={target} className="inline-flex items-center gap-1">
                <ChevronRight className="h-3 w-3 text-muted-foreground" />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-xs"
                  onClick={() => navigateTo(target)}
                >
                  {seg}
                </Button>
              </span>
            );
          })}
        </div>

        {filesQuery.isLoading ? (
          <div className="flex items-center justify-center px-4 py-8 text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
            {t("common.loading")}
          </div>
        ) : filesQuery.isError ? (
          <div className="px-4 py-6 text-center text-xs text-destructive">
            {t("projectFiles.loadError")}
          </div>
        ) : filesQuery.data?.entries.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">
            {t("projectFiles.empty")}
          </div>
        ) : (
          <ul className="flex flex-col gap-0.5 px-2 py-2">
            {filesQuery.data?.entries.map((entry) => {
              const active = entry.path === selectedPath;
              const Icon = entry.type === "directory" ? Folder : FileText;
              return (
                <li key={entry.path}>
                  <button
                    type="button"
                    onClick={() => openEntry(entry)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition",
                      active
                        ? "bg-primary/10 text-foreground"
                        : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        entry.type === "directory"
                          ? "text-amber-500"
                          : "text-muted-foreground",
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {entry.name}
                    </span>
                    {entry.type === "file" && (
                      <span className="shrink-0 text-xs text-muted-foreground/70">
                        {formatSize(entry.size)}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      <main className="min-h-0 overflow-hidden">
        {!selectedPath ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
            {t("projectFiles.selectFile")}
          </div>
        ) : fileQuery.isLoading ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
            {t("common.loading")}
          </div>
        ) : fileQuery.isError ? (
          <div className="flex h-full items-center justify-center text-sm text-destructive">
            {t("projectFiles.loadError")}
          </div>
        ) : (
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-2 border-b border-border bg-card/30 px-4 py-2 text-xs">
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="truncate font-mono text-foreground">
                {selectedPath}
              </span>
              <span className="ml-auto shrink-0 text-muted-foreground">
                {formatSize(fileQuery.data?.stat.size ?? 0)}
              </span>
            </div>
            <pre className="min-h-0 flex-1 overflow-auto bg-background px-4 py-3 font-mono text-xs leading-relaxed">
              {fileQuery.data?.content ?? ""}
            </pre>
          </div>
        )}
      </main>
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
