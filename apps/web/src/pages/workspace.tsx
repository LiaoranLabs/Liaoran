import { useQueries, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileCode,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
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
import {
  planUploadLimits,
  UNBOUNDED_UPLOAD_LIMITS,
  WORKSPACE_UPLOAD_CONFLICTS,
  type WorkspaceUploadConflict,
  type WorkspaceUploadLimitViolation,
} from "@liaoran/shared/files/workspace-upload";
import {
  FILE_PREVIEW_MAX_BYTES,
  previewNeedsTextContent,
} from "@liaoran/shared/files/file-preview";
import {
  projectNameById,
  workspaceEntryDisplayName,
} from "@liaoran/shared/files/workspace-display";
import { toast } from "sonner";
import { api } from "@/api/client";
import {
  FileViewer,
} from "@/components/projects/project-file-viewer";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import {
  sandboxApiBase,
  sandboxDisplayName,
  useSandboxDirEntries,
  useSandboxFilePreview,
  useSandboxList,
  useSandboxMkdir,
  type SandboxFileMetadata,
} from "@/hooks/use-sandbox";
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
  useWorkspaceFile,
  useWorkspaceGlob,
} from "@/hooks/use-workspace-files";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { createWorkspaceMarkdownHrefResolver } from "@/lib/markdown-links";
import { cn } from "@/lib/utils";
import {
  collectDroppedUploadFiles,
  getUploadRelativePath,
  getWorkspaceUploadLimitViolationForFiles,
  workspaceUploadUrl,
} from "@/lib/workspace-upload";
import { enqueueUploadBatch } from "@/lib/upload-manager";
import {
  copyToClipboard,
  dirOf,
  joinPath,
  stripTrailingSlash,
} from "@/lib/workspace-paths";

// Full-page explorer over the user's unified UserWorkspace. Tree is
// react-arborist, lazy-loaded per directory via `expanded` + useQueries;
// the right pane reuses the project FileViewer fed by useWorkspaceFile.

interface ArboristNode {
  id: string; // absolute path — guaranteed unique
  name: string; // basename (== what the agent and user both see)
  type: "file" | "directory" | "symlink" | "sandboxDisk";
  size: number;
  mimeType: string | undefined;
  children?: ArboristNode[]; // present only on directories
  /** sandboxDisk only: has this disk ever been opened this session? */
  mounted?: boolean;
}

/**
 * Sandbox workbenches join the tree as external-disk root nodes under
 * a dedicated id namespace so every workspace handler (move, delete,
 * upload targeting, preview) can tell the two filesystems apart:
 *   sandbox://<key>            — the disk itself (container /workspace)
 *   sandbox://<key>/workspace… — a path inside the container
 * Nothing is fetched for a disk until its first expand ("mount") — an
 * unmounted row never touches (and never revives) the container.
 */
const SBX = "sandbox://";

function sandboxIdParts(id: string): { key: string; path: string } {
  const rest = id.slice(SBX.length);
  const slash = rest.indexOf("/");
  return slash === -1
    ? { key: rest, path: "/workspace" }
    : { key: rest.slice(0, slash), path: rest.slice(slash) };
}

function sandboxBytesUrlFor(id: string): string {
  const { key, path } = sandboxIdParts(id);
  return `/api/sandbox/by-key/${encodeURIComponent(key)}/file/bytes?path=${encodeURIComponent(path)}`;
}

function buildSandboxTree(
  dirId: string,
  entriesByDirId: Map<string, SandboxFileMetadata[]>,
  expanded: Set<string>,
): ArboristNode[] {
  const entries = entriesByDirId.get(dirId);
  if (!entries) return [];
  const { key } = sandboxIdParts(dirId);
  const sorted = Array.from(entries).sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return sorted.map((entry) => {
    const id = `${SBX}${key}${entry.path}`;
    if (!entry.isDirectory) {
      return {
        id,
        name: entry.name,
        type: "file" as const,
        size: entry.size,
        mimeType: undefined,
      };
    }
    return {
      id,
      name: entry.name,
      type: "directory" as const,
      size: entry.size,
      mimeType: undefined,
      children: expanded.has(id)
        ? buildSandboxTree(id, entriesByDirId, expanded)
        : [],
    };
  });
}

interface ListResponse {
  dir: string;
  entries: WorkspaceFileEntry[];
}

const ROOT = "/";
const UPLOAD_CONFLICTS = WORKSPACE_UPLOAD_CONFLICTS;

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

function handleWorkspaceDownload(node: ArboristNode) {
  // Anchor click triggers the browser's download dialog using the
  // Content-Disposition: inline + filename header the bytes route
  // serves. Open in new tab as a fallback if the click is blocked.
  const a = document.createElement("a");
  a.href = node.id.startsWith(SBX)
    ? sandboxBytesUrlFor(node.id)
    : bytesUrlFor(node.id);
  a.download = node.name;
  a.rel = "noopener";
  a.target = "_blank";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Unique directories an upload batch writes into: each target's
 *  parent chain from its dir up to (and including) the base dir. */
function collectUploadDirs(baseDir: string, files: File[]): Set<string> {
  const dirs = new Set<string>([baseDir]);
  for (const f of files) {
    let dir = dirOf(joinPath(baseDir, getUploadRelativePath(f)));
    while (dir.length >= baseDir.length && !dirs.has(dir)) {
      dirs.add(dir);
      dir = dirOf(dir);
    }
  }
  return dirs;
}

function buildTree(
  dir: string,
  entriesByDir: Map<string, WorkspaceFileEntry[]>,
  expanded: Set<string>,
  projectNames?: Map<string, string>,
): ArboristNode[] {
  const entries = entriesByDir.get(dir);
  if (!entries) return [];
  const sorted = entries.toSorted((a, b) => {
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
      ? buildTree(entry.path, entriesByDir, expanded, projectNames)
      : [];
    // Pinned project dirs are keyed by projectId (/projects/<id>) —
    // render the project's display name instead of the raw UUID. The
    // node id stays the real path, so every action still works.
    return {
      id: entry.path,
      name: workspaceEntryDisplayName(dir, entry, projectNames),
      type: "directory",
      size: entry.size,
      mimeType: entry.mimeType,
      children,
    };
  });
}

// Existing explorer state is intentionally kept together for now; this bugfix
// only changes upload quota validation.
// eslint-disable-next-line react-doctor/no-giant-component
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
  // Deep-link sync updates independent tree, focus, and selection state.
  // eslint-disable-next-line react-doctor/no-cascading-set-state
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
  // Prompts and toasts show the container path, not the sandbox:// id.
  const uploadDirLabel = uploadDir.startsWith(SBX)
    ? sandboxIdParts(uploadDir).path
    : uploadDir;

  // `expanded` holds both workspace dirs and sandbox:// ids — split
  // per backend, each side lazily fetching only its own open dirs.
  const expandedList = useMemo(
    () => Array.from(expanded).filter((id) => !id.startsWith(SBX)).sort(),
    [expanded],
  );
  const sbxDirs = useMemo(
    () =>
      Array.from(expanded)
        .filter((id) => id.startsWith(SBX))
        .sort()
        .map((id) => {
          const { key, path } = sandboxIdParts(id);
          return {
            id,
            base: sandboxApiBase({ sandboxKey: key }),
            path,
          };
        }),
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
  const { entriesById: sbxEntriesByDirId } = useSandboxDirEntries(sbxDirs);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps, react-doctor/exhaustive-deps
  }, [expandedList, dirQueriesKey]);

  // No status polling here — the tree only needs the rows.
  const sandboxList = useSandboxList({ poll: false });
  const { data: projects = [] } = useProjects(true);

  // Two memos so sandbox churn (list refetches, disk expands) never
  // rebuilds the workspace tree recursion, and vice versa. The server
  // returns rows most-recently-used first.
  const projectNames = useMemo(() => projectNameById(projects), [projects]);
  const wsTree = useMemo(
    () => buildTree(ROOT, entriesByDir, expanded, projectNames),
    [entriesByDir, expanded, projectNames],
  );
  const diskTree = useMemo(
    () =>
      (sandboxList.data ?? []).map((entry): ArboristNode => {
        const id = `${SBX}${entry.sandboxKey}`;
        return {
          id,
          name: sandboxDisplayName(entry.projectId, projects),
          type: "sandboxDisk",
          size: 0,
          mimeType: undefined,
          // "Mount" hint = this disk hasn't been opened (no listing
          // cached) — expanding is the container-reviving touch.
          mounted: expanded.has(id) || sbxEntriesByDirId.has(id),
          children: expanded.has(id)
            ? buildSandboxTree(id, sbxEntriesByDirId, expanded)
            : [],
        };
      }),
    [sandboxList.data, projects, sbxEntriesByDirId, expanded],
  );
  const treeData = useMemo(
    () => [...wsTree, ...diskTree],
    [wsTree, diskTree],
  );

  const rootLoading = dirQueries[0]?.isLoading ?? false;
  const rootError = dirQueries[0]?.isError ?? false;

  const del = useDeleteWorkspaceFile();
  const billingUsage = useBillingUsage();
  const mkdir = useMkdirWorkspace();
  const mv = useMvWorkspace();
  const sbxMkdir = useSandboxMkdir();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [uploadConflict, setUploadConflict] =
    useState<WorkspaceUploadConflict>("overwrite");

  function handleNewFolder() {
    if (mkdir.isPending) return;
    const raw = window.prompt(
      t("workspace.newFolder.prompt").replace("{dir}", uploadDirLabel),
    );
    if (!raw) return;
    const name = raw
      .trim()
      .replace(/^\.+/, "")
      .replace(/[/\\]/g, "_");
    if (!name) return;
    if (uploadDir.startsWith(SBX)) {
      const { key, path: dir } = sandboxIdParts(uploadDir);
      sbxMkdir.mutate(
        { base: sandboxApiBase({ sandboxKey: key }), dir, name },
        {
          onSuccess: () =>
            setExpanded((prev) =>
              prev.has(uploadDir) ? prev : new Set(prev).add(uploadDir),
            ),
          onError: (e) =>
            toast.error(
              t("workspace.mkdirFailed").replace(
                "{error}",
                e instanceof Error ? e.message : String(e),
              ),
            ),
        },
      );
      return;
    }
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

  function handleUnmount(node: ArboristNode) {
    const { key } = sandboxIdParts(node.id);
    // Collapse the disk and every expanded dir under it first, so the
    // file-listing queries disable and stop reviving the container — then
    // stop it (the server backs up + tears the container down).
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const id of prev) {
        if (id === node.id || id.startsWith(`${node.id}/`)) next.delete(id);
      }
      return next;
    });
    if (selectedPath?.startsWith(node.id)) setSelectedPath(null);
    // Clear focus too — else uploadDir still resolves to this sandbox's
    // disk and the next New Folder/Upload would revive the container we
    // just stopped.
    if (focusedDir?.startsWith(node.id)) setFocusedDir(null);
    const base = sandboxApiBase({ sandboxKey: key });
    void api
      .post(`${base}/stop`, {})
      .catch(() => {})
      .finally(() => {
        qc.invalidateQueries({ queryKey: ["sandbox-list"] });
        qc.invalidateQueries({ queryKey: ["sandbox-status", base] });
      });
  }

  function handleDelete(node: ArboristNode) {
    if (node.id.startsWith(SBX)) return; // container files: read-only here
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
    if (files.length === 0) return;
    const violation = getWorkspaceUploadLimitViolationForFiles(
      files,
      uploadDir.startsWith(SBX)
        ? // Container files carry no plan quota — waive the size check
          // (keep file-count / path checks); server quota is the gate.
          UNBOUNDED_UPLOAD_LIMITS
        : billingUsage.data
          ? planUploadLimits(billingUsage.data.quotas)
          : undefined,
    );
    if (violation) {
      toast.error(formatWorkspaceUploadLimitViolation(violation));
      return;
    }
    // Uploads run in the module-level upload manager (XHR; workspace
    // writes serial, sandbox writes up to concurrency 3): they survive
    // SPA navigation, and the global UploadProgress widget shows per-file
    // progress. Toast strings are built HERE so i18n stays in React; the
    // manager fires them when the batch settles — possibly after this
    // page unmounted.
    // Error path goes through the quota-aware toast: a quota failure
    // (413 workspace_capacity_exceeded etc.) gets the upgrade action,
    // anything else falls back to the plain message.
    const notify = (
      kind: "success" | "error",
      message: string,
      errorBody?: unknown,
    ) =>
      kind === "success"
        ? toast.success(message)
        : showQuotaAwareErrorToast(t, errorBody, message);
    const dirLabel = uploadDirLabel;
    if (uploadDir.startsWith(SBX)) {
      // Container upload (overwrite semantics). Flat names only —
      // nested folder uploads stay workspace-only.
      const { key, path: dir } = sandboxIdParts(uploadDir);
      const base = sandboxApiBase({ sandboxKey: key });
      enqueueUploadBatch({
        items: files.map((f) => ({
          file: f,
          method: "POST" as const,
          kind: "sandbox" as const,
          url: `/api${base}/upload?path=${encodeURIComponent(`${dir}/${f.name}`)}`,
          name: f.name,
        })),
        invalidateKeys: [["sandbox-files", base, dir]],
        messages: {
          success: (written) =>
            t("workspace.uploadSuccess")
              .replace("{count}", String(written))
              .replace("{dir}", dirLabel),
          error: (err) => t("workspace.uploadFailed").replace("{error}", err),
        },
        notify,
      });
      return;
    }
    enqueueUploadBatch({
      items: files.map((f) => {
        const rel = getUploadRelativePath(f);
        return {
          file: f,
          method: "PUT" as const,
          kind: "workspace" as const,
          url: workspaceUploadUrl(joinPath(uploadDir, rel), uploadConflict),
          name: rel,
        };
      }),
      // Invalidate exactly the dirs this batch writes into (each
      // target's ancestor chain down to uploadDir — folder drops
      // create subdirectories) instead of refetching every expanded
      // dir in the workspace.
      invalidateKeys: [
        ...[...collectUploadDirs(uploadDir, files)].map((dir) => [
          "workspace-files",
          dir,
        ]),
        ["billing-usage"],
      ],
      messages: {
        success: (written, skipped) =>
          t("workspace.uploadSuccess")
            .replace("{count}", String(written))
            .replace("{dir}", uploadDir) +
          (skipped > 0
            ? ` ${t("workspace.uploadSkipped").replace("{count}", String(skipped))}`
            : ""),
        error: (err) => t("workspace.uploadFailed").replace("{error}", err),
      },
      notify,
    });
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

  // Preview data source forks on the selected id's namespace: the
  // workspace endpoint 400s on sandbox:// ids and vice versa.
  const sbxSelected =
    selectedPath && selectedPath.startsWith(SBX)
      ? sandboxIdParts(selectedPath)
      : null;
  // Size of the selected file, looked up from its directory listing —
  // the ONE source every selection entry (tree click, ?path= deep
  // link, search result) shares, so the oversize gate can't diverge
  // per entry. Null until the parent dir's listing loads.
  const selectedSize = (() => {
    if (!selectedPath) return null;
    const siblings = sbxSelected
      ? sbxEntriesByDirId.get(dirOf(selectedPath))
      : entriesByDir.get(dirOf(selectedPath));
    const targetPath = sbxSelected ? sbxSelected.path : selectedPath;
    return siblings?.find((e) => e.path === targetPath)?.size ?? null;
  })();
  // Skip the text-content fetch when it can't be used: image/pdf
  // stream from the bytes route, oversize files are download-only.
  const previewOversize =
    selectedSize != null && selectedSize > FILE_PREVIEW_MAX_BYTES;
  const previewWantsText =
    !!selectedPath &&
    !previewOversize &&
    previewNeedsTextContent(sbxSelected?.path ?? selectedPath, {
      platform: "web",
    });
  const fileQuery = useWorkspaceFile(
    sbxSelected || !previewWantsText ? null : selectedPath,
  );
  const sbxFileQuery = useSandboxFilePreview(
    sbxSelected && previewWantsText
      ? sandboxApiBase({ sandboxKey: sbxSelected.key })
      : null,
    sbxSelected?.path ?? null,
  );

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
                <Button type="button" variant="outline" size="sm" />
              }
            >
              {/* Uploads run in the background manager — the button
                  never locks; progress lives in the global widget. */}
              <UploadIcon className="mr-1.5 size-3.5" />
              {t("workspace.upload")}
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
                // Sandbox dirs are valid upload/mkdir targets too —
                // handleUpload/handleNewFolder fork on the id prefix.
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
              onDownload={handleWorkspaceDownload}
              onUnmount={handleUnmount}
            />
          )}
        </aside>

        <main className="min-w-0 flex-1">
          {selectedPath && sbxSelected ? (
            // Container file: read-only preview — no delete, and
            // markdown links can't resolve against workspace paths.
            <FileViewer
              path={sbxSelected.path}
              query={sbxFileQuery}
              oversize={previewOversize}
              bytesSrc={sandboxBytesUrlFor(selectedPath)}
              onClose={() => setSelectedPath(null)}
            />
          ) : selectedPath ? (
            <FileViewer
              path={selectedPath}
              query={fileQuery}
              oversize={previewOversize}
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
  onUnmount: (node: ArboristNode) => void;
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
  onUnmount,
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
        // Container paths are read-only from this page: no drag,
        // rename, or drops into them.
        disableDrag={(data) => data.id.startsWith(SBX)}
        disableEdit={(data) => data.id.startsWith(SBX)}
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
          parentNode.data.id.startsWith(SBX) ||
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
            onUnmount={onUnmount}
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
  onUnmount,
}: NodeRendererProps<ArboristNode> & {
  selectedPath: string | null;
  focusedDir: string | null;
  onDelete: (node: ArboristNode) => void;
  onCopyPath: (node: ArboristNode) => void;
  onDownload: (node: ArboristNode) => void;
  onUnmount: (node: ArboristNode) => void;
}) {
  const { t } = useI18n();
  const isDisk = node.data.type === "sandboxDisk";
  const isSandbox = node.data.id.startsWith(SBX);
  const isDir = node.data.type === "directory" || isDisk;
  const isSelected = node.data.id === selectedPath;
  const isFocusedDir = isDir && focusedDir === node.data.id;
  const Icon = isDir ? null : iconForFile(node.data.name);
  const activateNode = () => {
    if (isDir) node.toggle();
    else node.activate();
  };

  return (
    <div
      ref={dragHandle}
      style={style}
      role="treeitem"
      tabIndex={0}
      aria-selected={isSelected}
      className={cn(
        "group flex items-center gap-1.5 pr-1 text-sm transition-colors",
        !isSelected &&
          !isFocusedDir &&
          "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
        isFocusedDir && !isSelected && "bg-accent/50 text-foreground",
        isSelected && "bg-primary/10 text-foreground",
      )}
      onClick={activateNode}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        activateNode();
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
      {isDisk ? (
        <HardDrive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      ) : isDir ? (
        <FolderIcon open={node.isOpen} />
      ) : (
        Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{node.data.name}</span>
      {isDisk && !node.data.mounted && (
        <span className="shrink-0 text-[11px] text-muted-foreground/70 opacity-0 transition group-hover:opacity-100">
          {t("sandbox.files.mount")}
        </span>
      )}
      {isDisk && node.data.mounted && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onUnmount(node.data);
          }}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          {t("sandbox.files.unmount")}
        </button>
      )}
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
        {/* Container paths are read-only from this page — download is
            the only action a sandbox row offers. */}
        {!isSandbox && (
          <>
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
          </>
        )}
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
  const Icon = open ? FolderOpen : Folder;
  return (
    <Icon
      className="h-3.5 w-3.5 shrink-0 text-folder"
      aria-hidden="true"
    />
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
