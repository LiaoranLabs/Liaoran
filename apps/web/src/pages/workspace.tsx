import { useQueries, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileCode,
  FolderPlus,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload as UploadIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  Tree,
  type NodeRendererProps,
} from "react-arborist";
import type { WorkspaceUploadLimitViolation } from "@liaoran/shared/files/workspace-upload";
import { toast } from "sonner";
import { api } from "@/api/client";
import {
  FileViewer,
} from "@/components/projects/project-file-viewer";
import {
  formatSize,
  iconForFile,
} from "@/components/projects/project-file-tree.helpers";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  type WorkspaceFileEntry,
  useDeleteWorkspaceFile,
  useMkdirWorkspace,
  useMvWorkspace,
  useUploadWorkspaceFiles,
  useWorkspaceFile,
  useWorkspaceGlob,
} from "@/hooks/use-workspace-files";
import { useI18n } from "@/lib/i18n";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { createWorkspaceMarkdownHrefResolver } from "@/lib/markdown-links";
import { cn } from "@/lib/utils";
import {
  collectDroppedUploadFiles,
  getWorkspaceUploadLimitViolationForFiles,
  type WorkspaceUploadConflict,
} from "@/lib/workspace-upload";
import {
  copyToClipboard,
  dirOf,
  stripTrailingSlash,
} from "@/lib/workspace-paths";

// Full-page explorer over the user's unified UserWorkspace. Tree is
// react-arborist, lazy-loaded per directory via `expanded` + useQueries;
// the right pane reuses the project FileViewer fed by useWorkspaceFile.

interface ArboristNode {
  id: string; // absolute path — guaranteed unique
  name: string; // basename (== what the agent and user both see)
  type: "file" | "directory" | "symlink";
  size: number;
  mimeType: string | undefined;
  children?: ArboristNode[]; // present only on directories
}

interface ListResponse {
  dir: string;
  entries: WorkspaceFileEntry[];
}

const ROOT = "/";
const UPLOAD_CONFLICTS: WorkspaceUploadConflict[] = [
  "overwrite",
  "rename",
  "skip",
];

function bytesUrlFor(path: string): string {
  return `/api/workspace/file/bytes?path=${encodeURIComponent(path)}`;
}

function dragHasUploadFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes("Files");
}

function preventUploadDragOver(e: React.DragEvent) {
  if (!dragHasUploadFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
}

function buildTree(
  dir: string,
  entriesByDir: Map<string, WorkspaceFileEntry[]>,
  expanded: Set<string>,
): ArboristNode[] {
  const entries = entriesByDir.get(dir);
  if (!entries) return [];
  const sorted = [...entries].sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return sorted.map((entry) => {
    if (entry.type === "file" || entry.type === "symlink") {
      return {
        id: entry.path,
        name: entry.name,
        type: entry.type,
        size: entry.size,
        mimeType: entry.mimeType,
      };
    }
    // Unexpanded dirs get [] so arborist still shows the chevron.
    const children = expanded.has(entry.path)
      ? buildTree(entry.path, entriesByDir, expanded)
      : [];
    return {
      id: entry.path,
      name: entry.name,
      type: "directory",
      size: entry.size,
      mimeType: entry.mimeType,
      children,
    };
  });
}

export default function WorkspacePage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // Selecting a directory toggles expansion; only files set this.
  // `?path=` deep-links the file viewer from the agent transcript chip.
  const initialPath = (() => {
    const q = searchParams.get("path");
    return q && q.startsWith("/") ? q : null;
  })();
  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath);

  // Always includes ROOT; ancestors of a deep-linked path also pre-open.
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const s = new Set<string>([ROOT]);
    if (initialPath) {
      let cur = dirOf(initialPath);
      while (true) {
        s.add(cur);
        if (cur === ROOT) break;
        cur = dirOf(cur);
      }
    }
    return s;
  });

  // Consume `?path=` whenever it appears. This covers both first-load
  // deep links and same-page markdown links rendered inside FileViewer.
  useEffect(() => {
    const q = searchParams.get("path");
    if (q?.startsWith("/")) {
      setSelectedPath(q);
      setFocusedDir(dirOf(q));
      setExpanded((prev) => {
        const next = new Set(prev);
        let cur = dirOf(q);
        while (true) {
          next.add(cur);
          if (cur === ROOT) break;
          cur = dirOf(cur);
        }
        return next;
      });
    }
    if (!q) return;
    const next = new URLSearchParams(searchParams);
    next.delete("path");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const [search, setSearch] = useState("");
  const [searchActive, setSearchActive] = useState(false);

  // Drives where New Folder, Upload, and drop-from-OS land. Set
  // explicitly on directory click; falls back to the open file's
  // parent, then root. Independent of selectedPath so clicking a
  // file doesn't move the upload target.
  const [focusedDir, setFocusedDir] = useState<string | null>(null);
  const uploadDir = useMemo(() => {
    if (focusedDir) return focusedDir;
    if (selectedPath) return dirOf(selectedPath);
    return ROOT;
  }, [focusedDir, selectedPath]);

  const expandedList = useMemo(
    () => Array.from(expanded).sort(),
    [expanded],
  );
  const dirQueries = useQueries({
    queries: expandedList.map((dir) => ({
      queryKey: ["workspace-files", dir],
      queryFn: () =>
        api.get<ListResponse>(
          `/workspace/files?dir=${encodeURIComponent(dir)}`,
        ),
    })),
  });

  // Memo deps key on each query's dataUpdatedAt timestamp — useQueries
  // returns a fresh array on every render, so depending on `dirQueries`
  // directly would rebuild this map (and re-sort the tree below) every
  // render even when nothing changed.
  const dirQueriesKey = dirQueries.map((q) => q.dataUpdatedAt).join("|");
  const entriesByDir = useMemo(() => {
    const map = new Map<string, WorkspaceFileEntry[]>();
    expandedList.forEach((dir, i) => {
      const data = dirQueries[i]?.data;
      if (data) map.set(dir, data.entries);
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedList, dirQueriesKey]);

  const treeData = useMemo(
    () => buildTree(ROOT, entriesByDir, expanded),
    [entriesByDir, expanded],
  );

  const rootLoading = dirQueries[0]?.isLoading ?? false;
  const rootError = dirQueries[0]?.isError ?? false;

  const del = useDeleteWorkspaceFile();
  const upload = useUploadWorkspaceFiles();
  const mkdir = useMkdirWorkspace();
  const mv = useMvWorkspace();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [uploadConflict, setUploadConflict] =
    useState<WorkspaceUploadConflict>("overwrite");

  function handleNewFolder() {
    if (mkdir.isPending) return;
    const raw = window.prompt(
      t("workspace.newFolder.prompt").replace("{dir}", uploadDir),
    );
    if (!raw) return;
    const name = raw
      .trim()
      .replace(/^\.+/, "")
      .replace(/[/\\]/g, "_");
    if (!name) return;
    const target = `${stripTrailingSlash(uploadDir)}/${name}`;
    mkdir.mutate(
      { path: target },
      {
        onSuccess: () => {
          setExpanded((prev) => {
            if (prev.has(uploadDir)) return prev;
            const next = new Set(prev);
            next.add(uploadDir);
            return next;
          });
        },
        onError: (e) =>
          toast.error(
            t("workspace.mkdirFailed").replace(
              "{error}",
              e instanceof Error ? e.message : String(e),
            ),
          ),
      },
    );
  }

  async function handleMove(src: string, dest: string) {
    if (src === dest) return;
    try {
      await mv.mutateAsync({ src, dest });
      // Follow the file the user was viewing so the right pane doesn't 404.
      if (selectedPath === src) setSelectedPath(dest);
      if (focusedDir === src) setFocusedDir(dest);
    } catch (e) {
      toast.error(
        t("workspace.moveFailed").replace(
          "{error}",
          e instanceof Error ? e.message : String(e),
        ),
      );
    }
  }

  function handleDelete(node: ArboristNode) {
    if (del.isPending) return;
    const isDir = node.type === "directory";
    const confirmMsg = isDir
      ? t("workspace.deleteDirConfirm").replace("{name}", node.name)
      : t("workspace.deleteConfirm");
    if (!window.confirm(confirmMsg)) return;
    del.mutate(
      { path: node.id, recursive: isDir },
      {
        onSuccess: () => {
          if (selectedPath === node.id) setSelectedPath(null);
          // If the deleted node was an open directory, drop it from
          // the expanded set so we stop trying to fetch its children.
          if (isDir) {
            setExpanded((prev) => {
              if (!prev.has(node.id)) return prev;
              const next = new Set(prev);
              next.delete(node.id);
              return next;
            });
          }
        },
        onError: (e) =>
          toast.error(
            t("workspace.deleteFailed").replace(
              "{error}",
              e instanceof Error ? e.message : String(e),
            ),
          ),
      },
    );
  }

  function handleUpload(files: File[]) {
    if (files.length === 0 || upload.isPending) return;
    const violation = getWorkspaceUploadLimitViolationForFiles(files);
    if (violation) {
      toast.error(formatWorkspaceUploadLimitViolation(violation));
      return;
    }
    upload.mutate(
      { dir: uploadDir, files, conflict: uploadConflict },
      {
        onSuccess: (res) => {
          const skipped =
            res.skipped.length > 0
              ? ` ${t("workspace.uploadSkipped").replace("{count}", String(res.skipped.length))}`
              : "";
          toast.success(
            t("workspace.uploadSuccess")
              .replace("{count}", String(res.written.length))
              .replace("{dir}", uploadDir) + skipped,
          );
        },
        onError: (e) =>
          showQuotaAwareErrorToast(
            t,
            e,
            t("workspace.uploadFailed").replace(
              "{error}",
              e instanceof Error ? e.message : String(e),
            ),
          ),
      },
    );
  }

  function formatWorkspaceUploadLimitViolation(
    violation: WorkspaceUploadLimitViolation,
  ): string {
    switch (violation.code) {
      case "too_many_files":
        return t("workspace.uploadRejected.tooManyFiles").replace(
          "{max}",
          String(violation.max),
        );
      case "file_too_large":
        return t("workspace.uploadRejected.fileTooLarge")
          .replace("{name}", violation.name)
          .replace("{size}", formatSize(violation.size))
          .replace("{max}", formatSize(violation.max));
      case "total_too_large":
        return t("workspace.uploadRejected.totalTooLarge")
          .replace("{size}", formatSize(violation.size))
          .replace("{max}", formatSize(violation.max));
      case "path_too_deep":
        return t("workspace.uploadRejected.pathTooDeep")
          .replace("{name}", violation.name)
          .replace("{depth}", String(violation.depth))
          .replace("{max}", String(violation.max));
      case "path_too_long":
        return t("workspace.uploadRejected.pathTooLong")
          .replace("{name}", violation.name)
          .replace("{length}", String(violation.length))
          .replace("{max}", String(violation.max));
    }
  }

  const setDirectoryInputRef = useCallback((node: HTMLInputElement | null) => {
    directoryInputRef.current = node;
    if (!node) return;
    node.setAttribute("webkitdirectory", "");
    node.setAttribute("directory", "");
  }, []);

  function handleUploadDragEnter(e: React.DragEvent) {
    if (!dragHasUploadFiles(e)) return;
    e.preventDefault();
    setDragDepth((depth) => depth + 1);
  }

  function handleUploadDragLeave(e: React.DragEvent) {
    if (!dragHasUploadFiles(e)) return;
    e.preventDefault();
    setDragDepth((depth) => Math.max(0, depth - 1));
  }

  async function handleUploadDrop(e: React.DragEvent) {
    if (!dragHasUploadFiles(e)) return;
    e.preventDefault();
    setDragDepth(0);
    try {
      const files = await collectDroppedUploadFiles(e.dataTransfer);
      handleUpload(files);
    } catch (err) {
      toast.error(
        t("workspace.uploadFailed").replace(
          "{error}",
          err instanceof Error ? err.message : String(err),
        ),
      );
    }
  }

  function handleCopyPath(node: ArboristNode) {
    void copyToClipboard(node.id).then((ok) => {
      if (ok) toast.success(t("workspace.copyPath.done"));
    });
  }

  function handleDownload(node: ArboristNode) {
    // Anchor click triggers the browser's download dialog using the
    // Content-Disposition: inline + filename header the bytes route
    // serves. Open in new tab as a fallback if the click is blocked.
    const a = document.createElement("a");
    a.href = bytesUrlFor(node.id);
    a.download = node.name;
    a.rel = "noopener";
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  const globQuery = useWorkspaceGlob(search, { enabled: searchActive });

  // Debounce: search fires 300ms after the last keystroke.
  useEffect(() => {
    if (search.length === 0) {
      setSearchActive(false);
      return;
    }
    setSearchActive(false);
    const handle = setTimeout(() => setSearchActive(true), 300);
    return () => clearTimeout(handle);
  }, [search]);

  const fileQuery = useWorkspaceFile(selectedPath);

  function handleRefresh() {
    qc.invalidateQueries({ queryKey: ["workspace-files"] });
    qc.invalidateQueries({ queryKey: ["workspace-file"] });
    qc.invalidateQueries({ queryKey: ["workspace-glob"] });
  }

  // arborist reads `initialOpenState` once; we re-key the Tree on the
  // open-count so newly-expanded dirs pick up their freshly-fetched
  // children. Tradeoff: collapse/expand churns scroll position.
  const initialOpenState = useMemo(() => {
    const m: Record<string, boolean> = {};
    for (const dir of expanded) m[dir] = true;
    return m;
  }, [expanded]);

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={handleUploadDragEnter}
      onDragOver={preventUploadDragOver}
      onDragLeave={handleUploadDragLeave}
      onDrop={(e) => {
        void handleUploadDrop(e);
      }}
    >
      {dragDepth > 0 && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background/80 backdrop-blur-[1px]">
          <div className="rounded-md border border-dashed border-primary/60 bg-card px-4 py-3 text-sm font-medium text-foreground shadow-sm">
            {t("workspace.dropUpload")}
          </div>
        </div>
      )}
      <header className="flex shrink-0 flex-col gap-2 border-b border-border bg-card/30 px-4 py-3">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-semibold text-foreground">
            {t("workspace.title")}
          </h1>
          <span className="text-xs text-muted-foreground">
            {t("workspace.description")}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("workspace.search.placeholder")}
              className="h-8 pl-8 text-sm"
            />
          </div>
          <span
            className="hidden truncate rounded-md border border-border/60 bg-muted/30 px-2 py-1 font-mono text-[11px] text-muted-foreground md:inline-block"
            title={t("workspace.uploadHint").replace("{dir}", uploadDir)}
          >
            {uploadDir}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleRefresh}
            aria-label={t("workspace.refresh")}
            title={t("workspace.refresh")}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleNewFolder}
            disabled={mkdir.isPending}
            title={t("workspace.newFolder")}
          >
            {mkdir.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderPlus className="mr-1.5 h-3.5 w-3.5" />
            )}
            {t("workspace.newFolder")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={upload.isPending}
                />
              }
            >
              {upload.isPending ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <UploadIcon className="mr-1.5 size-3.5" />
              )}
              {upload.isPending
                ? t("workspace.uploading")
                : t("workspace.upload")}
              <ChevronDown className="ml-1 size-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
                {t("workspace.uploadFile")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => directoryInputRef.current?.click()}
              >
                {t("workspace.uploadFolder")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>
                {t("workspace.uploadConflict")}
              </DropdownMenuLabel>
              {UPLOAD_CONFLICTS.map((conflict) => (
                <DropdownMenuItem
                  key={conflict}
                  onClick={() => setUploadConflict(conflict)}
                >
                  <span className="flex-1">
                    {t(`workspace.uploadConflict.${conflict}`)}
                  </span>
                  {uploadConflict === conflict && (
                    <Check data-icon="inline-end" />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            aria-label={t("workspace.uploadFile")}
            onChange={(e) => {
              const list = e.target.files;
              if (!list) return;
              handleUpload(Array.from(list));
              // Reset so picking the same file again still fires change.
              e.target.value = "";
            }}
          />
          <input
            ref={setDirectoryInputRef}
            type="file"
            multiple
            className="hidden"
            aria-label={t("workspace.uploadFolder")}
            onChange={(e) => {
              const list = e.target.files;
              if (!list) return;
              handleUpload(Array.from(list));
              e.target.value = "";
            }}
          />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[320px] min-w-[240px] shrink-0 flex-col border-r border-border">
          {searchActive ? (
            <SearchResults
              query={globQuery}
              selectedPath={selectedPath}
              onSelect={(path) => {
                setSelectedPath(path);
                // Auto-expand ancestors so the result is visible in the
                // tree the moment the user closes search.
                setExpanded((prev) => {
                  const next = new Set(prev);
                  let cur = dirOf(path);
                  while (true) {
                    next.add(cur);
                    if (cur === ROOT) break;
                    cur = dirOf(cur);
                  }
                  return next;
                });
              }}
            />
          ) : rootLoading ? (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              …
            </div>
          ) : rootError ? (
            <div className="flex flex-1 items-center justify-center text-xs text-destructive">
              {t("workspace.loadError")}
            </div>
          ) : treeData.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-4 text-center text-xs italic text-muted-foreground/70">
              {t("workspace.empty")}
            </div>
          ) : (
            <WorkspaceTree
              data={treeData}
              initialOpenState={initialOpenState}
              selectedPath={selectedPath}
              focusedDir={focusedDir}
              onToggleDir={(id) => {
                setFocusedDir(id);
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                });
              }}
              onSelectFile={setSelectedPath}
              onMove={handleMove}
              onDelete={handleDelete}
              onCopyPath={handleCopyPath}
              onDownload={handleDownload}
            />
          )}
        </aside>

        <main className="min-w-0 flex-1">
          {selectedPath ? (
            <FileViewer
              path={selectedPath}
              query={fileQuery}
              bytesSrc={bytesUrlFor(selectedPath)}
              resolveMarkdownHref={(href, currentPath) =>
                createWorkspaceMarkdownHrefResolver(currentPath)(href)
              }
              onClose={() => setSelectedPath(null)}
              onDelete={() => {
                if (del.isPending) return;
                if (!window.confirm(t("workspace.deleteConfirm"))) return;
                del.mutate(
                  { path: selectedPath },
                  { onSuccess: () => setSelectedPath(null) },
                );
              }}
            />
          ) : (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
              {t("workspace.selectFile")}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

interface WorkspaceTreeProps {
  data: ArboristNode[];
  initialOpenState: Record<string, boolean>;
  selectedPath: string | null;
  focusedDir: string | null;
  onToggleDir: (id: string) => void;
  onSelectFile: (path: string) => void;
  /** Drag-drop and inline rename both funnel here. Returns a Promise
   *  so the multi-drop case can await all moves via Promise.all. */
  onMove: (src: string, dest: string) => Promise<void> | void;
  onDelete: (node: ArboristNode) => void;
  onCopyPath: (node: ArboristNode) => void;
  onDownload: (node: ArboristNode) => void;
}

function WorkspaceTree({
  data,
  initialOpenState,
  selectedPath,
  focusedDir,
  onToggleDir,
  onSelectFile,
  onMove,
  onDelete,
  onCopyPath,
  onDownload,
}: WorkspaceTreeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 320, height: 400 });
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const treeKey = Object.keys(initialOpenState).length;

  return (
    <div ref={containerRef} className="min-h-0 flex-1">
      <Tree<ArboristNode>
        key={treeKey}
        data={data}
        initialOpenState={initialOpenState}
        width={size.width}
        height={size.height}
        rowHeight={26}
        indent={14}
        openByDefault={false}
        disableMultiSelection
        // Only directories can be toggled, so we don't need to inspect
        // the node — just forward the id to our `expanded` mirror.
        onToggle={(id) => {
          onToggleDir(id);
        }}
        onActivate={(node) => {
          if (node.data.type === "file" || node.data.type === "symlink") {
            onSelectFile(node.data.id);
          }
        }}
        onRename={({ id, name }) => {
          const dest = `${stripTrailingSlash(dirOf(id))}/${name}`;
          if (dest !== id) onMove(id, dest);
        }}
        // Drop into root → parentId is null; otherwise it's the new
        // parent dir's absolute path. arborist's `index` (in-list
        // order) doesn't apply to a filesystem, ignore.
        onMove={({ dragIds, parentId }) => {
          const parent = parentId == null ? "" : stripTrailingSlash(parentId);
          // Multi-select drop: fire all moves in parallel. Each
          // mutation's onSuccess invalidates surgically by parent dir,
          // so concurrent calls don't duplicate fetches for the same
          // destination.
          void Promise.all(
            dragIds.map((dragId) => {
              const basename = dragId.split("/").pop() ?? "";
              return onMove(dragId, `${parent}/${basename}`);
            }),
          );
        }}
        // arborist doesn't catch "drop a node onto its own descendant"
        // and the server-side error is confusing — reject upfront.
        disableDrop={({ parentNode, dragNodes }) =>
          dragNodes.some(
            (n) =>
              parentNode.data.id === n.data.id ||
              parentNode.data.id.startsWith(`${n.data.id}/`),
          )
        }
      >
        {(props) => (
          <WorkspaceRow
            {...props}
            selectedPath={selectedPath}
            focusedDir={focusedDir}
            onDelete={onDelete}
            onCopyPath={onCopyPath}
            onDownload={onDownload}
          />
        )}
      </Tree>
    </div>
  );
}

function WorkspaceRow({
  node,
  style,
  dragHandle,
  selectedPath,
  focusedDir,
  onDelete,
  onCopyPath,
  onDownload,
}: NodeRendererProps<ArboristNode> & {
  selectedPath: string | null;
  focusedDir: string | null;
  onDelete: (node: ArboristNode) => void;
  onCopyPath: (node: ArboristNode) => void;
  onDownload: (node: ArboristNode) => void;
}) {
  const { t } = useI18n();
  const isDir = node.data.type === "directory";
  const isSelected = node.data.id === selectedPath;
  const isFocusedDir = isDir && focusedDir === node.data.id;
  const Icon = isDir ? null : iconForFile(node.data.name);

  return (
    <div
      ref={dragHandle}
      style={style}
      className={cn(
        "group flex items-center gap-1.5 pr-1 text-sm transition-colors",
        !isSelected &&
          !isFocusedDir &&
          "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
        isFocusedDir && !isSelected && "bg-accent/50 text-foreground",
        isSelected && "bg-primary/10 text-foreground",
      )}
      onClick={() => {
        if (isDir) node.toggle();
        else node.activate();
      }}
    >
      {isDir ? (
        <ChevronRight
          className={cn(
            "h-3 w-3 shrink-0 text-muted-foreground transition-transform",
            node.isOpen && "rotate-90",
          )}
        />
      ) : (
        <span className="w-3 shrink-0" aria-hidden="true" />
      )}
      {isDir ? (
        <FolderIcon open={node.isOpen} />
      ) : (
        Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{node.data.name}</span>
      {!isDir && (
        <span className="shrink-0 text-[11px] text-muted-foreground/70">
          {formatSize(node.data.size)}
        </span>
      )}
      <div
        className="ml-1 flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100"
        onClick={(e) => e.stopPropagation()}
      >
        {!isDir && (
          <RowButton
            label={t("workspace.download")}
            onClick={() => onDownload(node.data)}
          >
            <Download className="h-3 w-3" />
          </RowButton>
        )}
        <RowButton
          label={t("workspace.copyPath")}
          onClick={() => onCopyPath(node.data)}
        >
          <FileCode className="h-3 w-3" />
        </RowButton>
        <RowButton
          label={isDir ? t("workspace.deleteDir") : t("workspace.delete")}
          destructive
          onClick={() => onDelete(node.data)}
        >
          <Trash2 className="h-3 w-3" />
        </RowButton>
      </div>
    </div>
  );
}

function RowButton({
  label,
  destructive,
  onClick,
  children,
}: {
  label: string;
  destructive?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        "rounded p-1 transition",
        destructive
          ? "hover:bg-destructive/10 hover:text-destructive"
          : "hover:bg-accent/60 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function FolderIcon({ open }: { open: boolean }) {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0 text-folder"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {open ? (
        <path d="M2 7v11a2 2 0 0 0 2 2h14l4-8H6a2 2 0 0 0-2 2" />
      ) : (
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      )}
    </svg>
  );
}

function SearchResults({
  query,
  selectedPath,
  onSelect,
}: {
  query: ReturnType<typeof useWorkspaceGlob>;
  selectedPath: string | null;
  onSelect: (path: string) => void;
}) {
  const { t } = useI18n();
  if (query.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
        …
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 text-center text-xs text-destructive">
        {t("workspace.loadError")}
      </div>
    );
  }
  const matches = query.data?.matches ?? [];
  if (matches.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 text-center text-xs italic text-muted-foreground/70">
        {t("workspace.search.noResults")}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto py-1">
      {matches.map((m) => {
        const name = m.path.split("/").pop() || m.path;
        const Icon = iconForFile(name);
        const isSelected = m.path === selectedPath;
        return (
          <button
            key={m.path}
            type="button"
            onClick={() => onSelect(m.path)}
            className={cn(
              "flex w-full min-w-0 items-center gap-1.5 px-2 py-1 text-left text-sm transition-colors",
              isSelected
                ? "bg-primary/10 text-foreground"
                : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
              {m.path}
            </span>
          </button>
        );
      })}
      {query.data?.truncated && (
        <p className="px-3 py-2 text-[11px] italic text-muted-foreground/70">
          {t("workspace.search.truncated")}
        </p>
      )}
    </div>
  );
}
