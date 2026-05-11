import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  File,
  FileCode,
  FileJson,
  FileText,
  FolderClosed,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  useProjectFiles,
  type ProjectFileEntry,
} from "@/hooks/use-project-files";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Lazy-loading file tree for a workspace-shaped backend. Each
// directory is fetched on demand the first time the user expands it;
// React Query caches subsequent visits. Designed to live inside any
// sidebar/panel — selecting a file emits onSelectFile, the caller
// decides where to render the contents.

interface ListResponse {
  dir: string;
  entries: ProjectFileEntry[];
}

interface FileTreeProps {
  // Hook factory: same shape as `useProjectFiles` / `useAgentTaskFiles`.
  // Called once per (mounted) directory in the tree — rules of hooks
  // are satisfied because each `FileTreeChildren` instance corresponds
  // to one stable directory and the prop reference is stable across
  // renders of the same component.
  useFiles: (dir: string) => UseQueryResult<ListResponse, unknown>;
  // Bumps the React Query keys this tree depends on. Wired to the
  // header refresh button.
  onRefresh: () => void;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  /** Show the "Files" header bar with refresh button. */
  showHeader?: boolean;
  /** Label shown next to the folder icon when `showHeader` is true. */
  headerLabel?: string;
  /** Shown when the root directory is empty. */
  rootEmpty?: string;
}

export function FileTree({
  useFiles,
  onRefresh,
  selectedPath,
  onSelectFile,
  showHeader = true,
  headerLabel,
  rootEmpty,
}: FileTreeProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(["/"]));

  function toggleExpanded(path: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  return (
    <div className="flex flex-col">
      {showHeader && (
        <div className="flex items-center gap-1 px-2">
          <span className="flex-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <FolderOpen className="mr-1 inline h-3 w-3 align-[-2px] text-amber-500" />
            {headerLabel ?? t("sidebar.files")}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onRefresh}
            title={t("projectFiles.refresh")}
            aria-label={t("projectFiles.refresh")}
          >
            <RefreshCw className="h-3 w-3" />
          </Button>
        </div>
      )}
      <FileTreeChildren
        useFiles={useFiles}
        dir="/"
        depth={0}
        expanded={expanded}
        toggleExpanded={toggleExpanded}
        selectedPath={selectedPath}
        onSelectFile={onSelectFile}
        rootEmpty={rootEmpty ?? t("projectFiles.empty")}
      />
    </div>
  );
}

// Project-scoped convenience wrapper — preserves existing callers'
// API. AgentTaskFileTree provides the same surface for the agent
// terminal panel.
export function ProjectFileTree({
  projectId,
  selectedPath,
  onSelectFile,
  showHeader = true,
}: {
  projectId: string;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  showHeader?: boolean;
}) {
  const qc = useQueryClient();
  return (
    <FileTree
      useFiles={(dir) => useProjectFiles(projectId, dir)}
      onRefresh={() => {
        qc.invalidateQueries({ queryKey: ["project-files", projectId] });
        qc.invalidateQueries({ queryKey: ["project-file", projectId] });
      }}
      selectedPath={selectedPath}
      onSelectFile={onSelectFile}
      showHeader={showHeader}
    />
  );
}

interface ChildrenProps {
  useFiles: FileTreeProps["useFiles"];
  dir: string;
  depth: number;
  expanded: Set<string>;
  toggleExpanded: (path: string) => void;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  /** Shown when the directory is the tree root and is empty. */
  rootEmpty?: string;
}

function FileTreeChildren(props: ChildrenProps) {
  const { t } = useI18n();
  const filesQuery = props.useFiles(props.dir);
  const indent = Math.max(props.depth * 12 + 8, 8);

  if (filesQuery.isLoading) {
    return (
      <div
        className="flex items-center gap-2 py-1 text-xs text-muted-foreground"
        style={{ paddingLeft: indent }}
      >
        <Loader2 className="h-3 w-3 animate-spin" />
        {t("common.loading")}
      </div>
    );
  }
  if (filesQuery.isError) {
    return (
      <div
        className="py-1 text-xs text-destructive"
        style={{ paddingLeft: indent }}
      >
        {t("projectFiles.loadError")}
      </div>
    );
  }
  const entries = filesQuery.data?.entries ?? [];
  if (entries.length === 0) {
    return (
      <div
        className="py-1 text-xs italic text-muted-foreground/60"
        style={{ paddingLeft: indent }}
      >
        {props.depth === 0 && props.rootEmpty
          ? props.rootEmpty
          : t("projectFiles.emptyDir")}
      </div>
    );
  }

  // Directories first, then files; alphabetically within each group.
  const sorted = [...entries].sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return (
    <ul className="flex flex-col">
      {sorted.map((entry) => (
        <FileTreeNode
          key={entry.path}
          entry={entry}
          useFiles={props.useFiles}
          depth={props.depth}
          expanded={props.expanded}
          toggleExpanded={props.toggleExpanded}
          selectedPath={props.selectedPath}
          onSelectFile={props.onSelectFile}
        />
      ))}
    </ul>
  );
}

interface NodeProps {
  entry: ProjectFileEntry;
  useFiles: FileTreeProps["useFiles"];
  depth: number;
  expanded: Set<string>;
  toggleExpanded: (path: string) => void;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
}

function FileTreeNode(props: NodeProps) {
  const { entry, depth } = props;
  const isDir = entry.type === "directory";
  const isOpen = isDir && props.expanded.has(entry.path);
  const isSelected = entry.path === props.selectedPath;
  const indent = depth * 12 + 8;

  const Icon: LucideIcon = isDir
    ? isOpen
      ? FolderOpen
      : FolderClosed
    : iconForFile(entry.name);

  return (
    <li>
      <button
        type="button"
        onClick={() =>
          isDir
            ? props.toggleExpanded(entry.path)
            : props.onSelectFile(entry.path)
        }
        className={cn(
          "flex w-full items-center gap-1.5 py-1 pr-2 text-left text-sm transition-colors",
          isSelected
            ? "bg-primary/10 text-foreground"
            : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
        )}
        style={{ paddingLeft: indent }}
      >
        {isDir ? (
          <ChevronRight
            className={cn(
              "h-3 w-3 shrink-0 text-muted-foreground transition-transform",
              isOpen && "rotate-90",
            )}
          />
        ) : (
          <span className="w-3 shrink-0" aria-hidden="true" />
        )}
        <Icon
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            isDir ? "text-amber-500" : "text-muted-foreground",
          )}
        />
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        {!isDir && (
          <span className="shrink-0 text-xs text-muted-foreground/70">
            {formatSize(entry.size)}
          </span>
        )}
      </button>
      {isOpen && (
        <FileTreeChildren
          useFiles={props.useFiles}
          dir={entry.path}
          depth={depth + 1}
          expanded={props.expanded}
          toggleExpanded={props.toggleExpanded}
          selectedPath={props.selectedPath}
          onSelectFile={props.onSelectFile}
        />
      )}
    </li>
  );
}

// ── Helpers (also used by ProjectFileViewer + AgentTaskFileViewer) ──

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
