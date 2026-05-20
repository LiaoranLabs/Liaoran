import { useQueries, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  Download,
  FileCode,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload as UploadIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  Tree,
  type NodeRendererProps,
} from "react-arborist";
import { toast } from "sonner";
import { api } from "@/api/client";
import {
  FileViewer,
} from "@/components/projects/project-file-viewer";
import {
  formatSize,
  iconForFile,
} from "@/components/projects/project-file-tree";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type WorkspaceFileEntry,
  useDeleteWorkspaceFile,
  useUploadWorkspaceFiles,
  useWorkspaceFile,
  useWorkspaceGlob,
} from "@/hooks/use-workspace-files";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Full-page workspace explorer. The whole user filesystem lives in
// one UserWorkspace DO; this page exposes it directly, in contrast to
// the project / agent-task scoped trees that surface a narrow slice.
//
// Tree is react-arborist (lazy-loaded per directory via expanded set +
// useQueries). The right pane reuses the same FileViewer the project
// page uses, fed by the workspace-scoped useWorkspaceFile hook.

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

function dirOf(path: string): string {
  if (path === ROOT) return ROOT;
  const idx = path.lastIndexOf("/");
  if (idx <= 0) return ROOT;
  return path.slice(0, idx) || ROOT;
}

function bytesUrlFor(path: string): string {
  return `/api/workspace/file/bytes?path=${encodeURIComponent(path)}`;
}

// Build the tree from the per-directory cache map. We only descend
// into directories the user has actually expanded — everything else
// stays an empty `[]` so arborist still renders the chevron.
function buildTree(
  dir: string,
  entriesByDir: Map<string, WorkspaceFileEntry[]>,
  expanded: Set<string>,
): ArboristNode[] {
  const entries = entriesByDir.get(dir);
  if (!entries) return [];
  // Directories first, then files; alphabetical within each.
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
    // Directory — recurse only if expanded, otherwise leave the children
    // array empty so arborist treats it as an unloaded internal node.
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

  // Selected file (drives the right viewer pane). Selecting a
  // directory does NOT set this — it just toggles expansion. The
  // initial value comes from `?path=` so deep-links from the agent
  // transcript chip open the right file without an extra click.
  const initialPath = (() => {
    const q = searchParams.get("path");
    return q && q.startsWith("/") ? q : null;
  })();
  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath);

  // Directories the user has expanded (always includes ROOT, plus
  // every ancestor of an initial deep-linked path so the tree opens
  // to it on mount).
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

  // Strip the `?path=` once we've consumed it. Without this, hitting
  // Refresh or sharing the URL after navigating would keep forcing
  // the same selection — surprising behavior. Use replace so it
  // doesn't pollute browser history.
  useEffect(() => {
    if (!searchParams.has("path")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("path");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live-glob search — empty string means "tree mode".
  const [search, setSearch] = useState("");
  const [searchActive, setSearchActive] = useState(false);

  // Currently-focused directory for upload target. Defaults to the
  // selected file's parent dir if any, else ROOT. The chip in the
  // toolbar surfaces this so the user knows where the upload lands.
  const uploadDir = useMemo(() => {
    if (selectedPath) return dirOf(selectedPath);
    return ROOT;
  }, [selectedPath]);

  // Fetch every expanded directory in parallel. `useQueries` will
  // happily share cached entries with `useWorkspaceFiles` elsewhere.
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

  const entriesByDir = useMemo(() => {
    const map = new Map<string, WorkspaceFileEntry[]>();
    expandedList.forEach((dir, i) => {
      const data = dirQueries[i]?.data;
      if (data) map.set(dir, data.entries);
    });
    return map;
  }, [expandedList, dirQueries]);

  const treeData = useMemo(
    () => buildTree(ROOT, entriesByDir, expanded),
    [entriesByDir, expanded],
  );

  const rootLoading = dirQueries[0]?.isLoading ?? false;
  const rootError = dirQueries[0]?.isError ?? false;

  // ── Mutations ────────────────────────────────────────────────
  const del = useDeleteWorkspaceFile();
  const upload = useUploadWorkspaceFiles();
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    upload.mutate(
      { dir: uploadDir, files },
      {
        onSuccess: (res) => {
          toast.success(
            t("workspace.uploadSuccess")
              .replace("{count}", String(res.written.length))
              .replace("{dir}", uploadDir),
          );
        },
        onError: (e) =>
          toast.error(
            t("workspace.uploadFailed").replace(
              "{error}",
              e instanceof Error ? e.message : String(e),
            ),
          ),
      },
    );
  }

  function handleCopyPath(node: ArboristNode) {
    void navigator.clipboard.writeText(node.id).then(
      () => toast.success(t("workspace.copyPath.done")),
      () => {
        /* clipboard blocked — silently no-op; browser surfaces its own
         *  warning */
      },
    );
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

  // ── Search ──────────────────────────────────────────────────
  const globQuery = useWorkspaceGlob(search, { enabled: searchActive });

  // Debounce: a search is "active" 300ms after the user stops typing.
  useEffect(() => {
    if (search.length === 0) {
      setSearchActive(false);
      return;
    }
    setSearchActive(false);
    const handle = setTimeout(() => setSearchActive(true), 300);
    return () => clearTimeout(handle);
  }, [search]);

  // ── Render ───────────────────────────────────────────────────
  const fileQuery = useWorkspaceFile(selectedPath);

  function handleRefresh() {
    qc.invalidateQueries({ queryKey: ["workspace-files"] });
    qc.invalidateQueries({ queryKey: ["workspace-file"] });
    qc.invalidateQueries({ queryKey: ["workspace-glob"] });
  }

  // react-arborist's `initialOpenState` is read once; we want every
  // currently-expanded dir to be open. Pass the latest snapshot of
  // `expanded` and key the Tree on the size so it rebuilds when the
  // user expands a new directory. Cheaper than maintaining a controlled
  // open state and avoids a class of subtle stale-state bugs.
  const initialOpenState = useMemo(() => {
    const m: Record<string, boolean> = {};
    for (const dir of expanded) m[dir] = true;
    return m;
  }, [expanded]);

  return (
    <div className="flex h-full min-h-0 flex-col">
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
            onClick={() => fileInputRef.current?.click()}
            disabled={upload.isPending}
          >
            {upload.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <UploadIcon className="mr-1.5 h-3.5 w-3.5" />
            )}
            {upload.isPending
              ? t("workspace.uploading")
              : t("workspace.upload")}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const list = e.target.files;
              if (!list) return;
              handleUpload(Array.from(list));
              // Reset so picking the same file again still fires change.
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
              onToggleDir={(id) =>
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onSelectFile={setSelectedPath}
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

// ── Tree renderer (react-arborist) ────────────────────────────

interface WorkspaceTreeProps {
  data: ArboristNode[];
  initialOpenState: Record<string, boolean>;
  selectedPath: string | null;
  onToggleDir: (id: string) => void;
  onSelectFile: (path: string) => void;
  onDelete: (node: ArboristNode) => void;
  onCopyPath: (node: ArboristNode) => void;
  onDownload: (node: ArboristNode) => void;
}

function WorkspaceTree({
  data,
  initialOpenState,
  selectedPath,
  onToggleDir,
  onSelectFile,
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

  // Re-key the tree on the open-state map's size so newly-opened nodes
  // pick up freshly-fetched children. Without this, arborist memoizes
  // the tree shape and the new children never appear until the user
  // collapses + re-opens.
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
        // Toggle is fired on every dir open/close. We mirror arborist's
        // open state into our `expanded` set so the lazy fetcher knows
        // what to load.
        onToggle={(id) => {
          // Look up the node in our flat data to decide if it's a dir
          // (arborist doesn't pass the node here, only the id).
          // Cheap: only directories can be toggled.
          onToggleDir(id);
        }}
        onActivate={(node) => {
          if (node.data.type === "file" || node.data.type === "symlink") {
            onSelectFile(node.data.id);
          }
        }}
      >
        {(props) => (
          <WorkspaceRow
            {...props}
            selectedPath={selectedPath}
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
  onDelete,
  onCopyPath,
  onDownload,
}: NodeRendererProps<ArboristNode> & {
  selectedPath: string | null;
  onDelete: (node: ArboristNode) => void;
  onCopyPath: (node: ArboristNode) => void;
  onDownload: (node: ArboristNode) => void;
}) {
  const { t } = useI18n();
  const isDir = node.data.type === "directory";
  const isSelected = node.data.id === selectedPath;
  const Icon = isDir ? null : iconForFile(node.data.name);

  return (
    <div
      ref={dragHandle}
      style={style}
      className={cn(
        "group flex items-center gap-1.5 pr-1 text-sm transition-colors",
        isSelected
          ? "bg-primary/10 text-foreground"
          : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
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

// Render a folder icon that flips open/closed without pulling in two
// distinct lucide components inline (keeps the row component compact).
function FolderIcon({ open }: { open: boolean }) {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0 text-amber-500"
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

// ── Search results panel ─────────────────────────────────────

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
