import { ChevronRight, Download, Folder, FolderOpen } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Tree, type NodeRendererProps } from "react-arborist";
import { FileViewer } from "@/components/projects/project-file-viewer";
import {
  formatSize,
  iconForFile,
} from "@/components/projects/project-file-tree.helpers";
import {
  FILE_PREVIEW_MAX_BYTES,
  previewNeedsTextContent,
} from "@liaoran/shared/files/file-preview";
import {
  sandboxApiBase,
  useSandboxDirEntries,
  useSandboxFilePreview,
  type SandboxFileMetadata,
  type SandboxTarget,
} from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Tree + Viewer explorer over ONE sandbox's container filesystem —
// the same layout and row language as the workspace Files page, minus
// the write operations (container paths are read-only from the UI;
// upload/mkdir live on the Files page tree). Node ids are container
// paths, lazily listed per expanded directory via the shared
// use-sandbox hooks (one cache across all sandbox surfaces).

const ROOT = "/workspace";

interface ExplorerNode {
  id: string; // absolute container path
  name: string;
  type: "file" | "directory";
  size: number;
  children?: ExplorerNode[];
}

function buildTree(
  dir: string,
  entriesByDir: Map<string, SandboxFileMetadata[]>,
  expanded: Set<string>,
): ExplorerNode[] {
  const entries = entriesByDir.get(dir);
  if (!entries) return [];
  const sorted = [...entries].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return sorted.map((entry) =>
    entry.isDirectory
      ? {
          id: entry.path,
          name: entry.name,
          type: "directory" as const,
          size: entry.size,
          children: expanded.has(entry.path)
            ? buildTree(entry.path, entriesByDir, expanded)
            : [],
        }
      : {
          id: entry.path,
          name: entry.name,
          type: "file" as const,
          size: entry.size,
        },
  );
}

export function SandboxExplorer({ target }: { target: SandboxTarget }) {
  const { t } = useI18n();
  const base = sandboxApiBase(target);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([ROOT]));
  // Size rides along so oversize files can skip the content fetch.
  const [selected, setSelected] = useState<{
    path: string;
    size: number;
  } | null>(null);
  const selectedPath = selected?.path ?? null;

  const dirs = useMemo(
    () =>
      Array.from(expanded)
        .sort()
        .map((dir) => ({ id: dir, base, path: dir })),
    [expanded, base],
  );
  const { entriesById, firstLoading } = useSandboxDirEntries(dirs);

  const treeData = useMemo(
    () => buildTree(ROOT, entriesById, expanded),
    [entriesById, expanded],
  );

  // Skip the text-content fetch when it can't be used: image/pdf
  // stream from the bytes route, oversize files are download-only.
  const oversize = !!selected && selected.size > FILE_PREVIEW_MAX_BYTES;
  const wantsText =
    !!selectedPath && !oversize && previewNeedsTextContent(selectedPath, { platform: "web" });
  const fileQuery = useSandboxFilePreview(base, wantsText ? selectedPath : null);

  const initialOpenState = useMemo(() => {
    const m: Record<string, boolean> = {};
    for (const dir of expanded) m[dir] = true;
    return m;
  }, [expanded]);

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

  const bytesSrc = (path: string) =>
    `/api${base}/file/bytes?path=${encodeURIComponent(path)}`;

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-[320px] min-w-[240px] shrink-0 flex-col border-r border-border">
        {firstLoading ? (
          <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
            …
          </div>
        ) : treeData.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-4 text-center text-xs italic text-muted-foreground/70">
            {t("sandbox.files.empty")}
          </div>
        ) : (
          <div ref={containerRef} className="min-h-0 flex-1">
            <Tree<ExplorerNode>
              key={Object.keys(initialOpenState).length}
              data={treeData}
              initialOpenState={initialOpenState}
              width={size.width}
              height={size.height}
              rowHeight={26}
              indent={14}
              openByDefault={false}
              disableMultiSelection
              disableDrag
              disableEdit
              disableDrop={() => true}
              onToggle={(id) => {
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                });
              }}
              onActivate={(node) => {
                if (node.data.type === "file") {
                  setSelected({ path: node.data.id, size: node.data.size });
                }
              }}
            >
              {(props) => (
                <ExplorerRow
                  {...props}
                  selectedPath={selectedPath}
                  downloadHref={bytesSrc}
                />
              )}
            </Tree>
          </div>
        )}
      </aside>
      <main className="min-w-0 flex-1">
        {selectedPath ? (
          <FileViewer
            path={selectedPath}
            query={fileQuery}
            bytesSrc={bytesSrc(selectedPath)}
            oversize={oversize}
            onClose={() => setSelected(null)}
          />
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
            {t("workspace.selectFile")}
          </div>
        )}
      </main>
    </div>
  );
}

function ExplorerRow({
  node,
  style,
  dragHandle,
  selectedPath,
  downloadHref,
}: NodeRendererProps<ExplorerNode> & {
  selectedPath: string | null;
  downloadHref: (path: string) => string;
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
        !isSelected &&
          "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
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
        node.isOpen ? (
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )
      ) : (
        Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{node.data.name}</span>
      {!isDir && (
        <>
          <span className="shrink-0 text-[11px] text-muted-foreground/70">
            {formatSize(node.data.size)}
          </span>
          <a
            href={downloadHref(node.data.id)}
            download={node.data.name}
            title={t("workspace.download")}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition hover:bg-accent hover:text-foreground group-hover:opacity-100"
            onClick={(e) => e.stopPropagation()}
          >
            <Download className="h-3 w-3" />
          </a>
        </>
      )}
    </div>
  );
}
