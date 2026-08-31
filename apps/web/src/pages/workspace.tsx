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
  Share2,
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
  useShareWorkspaceFile,
  useStopSharingWorkspaceFile,
  useWorkspaceFile,
  useWorkspaceFileShare,
  useWorkspaceFileShares,
  useWorkspaceGlob,
  workspaceFileSharesKey,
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
  buildWorkspaceSharedTree,
  filterWorkspaceSharedFiles,
} from "@/lib/workspace-shared-tree";
import {
  copyToClipboard,
  dirOf,
  joinPath,
  stripTrailingSlash,
} from "@/lib/workspace-paths";





interface ArboristNode {
  id: string;
  name: string;
  type: "file" | "directory" | "symlink" | "sandboxDisk";
  size: number;
  mimeType: string | undefined;
  children?: ArboristNode[];

  mounted?: boolean;
}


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

    const children = expanded.has(entry.path)
      ? buildTree(entry.path, entriesByDir, expanded, projectNames)
      : [];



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



export default function WorkspacePage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();



  const initialPath = (() => {
    const q = searchParams.get("path");
    return q && q.startsWith("/") ? q : null;
  })();
  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath);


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
  const [sharedOnly, setSharedOnly] = useState(false);
  const sharedFilesQuery = useWorkspaceFileShares({ enabled: sharedOnly });
  const {
    data: sharedFilePages,
    fetchNextPage: fetchNextSharedFiles,
    hasNextPage: hasMoreSharedFiles,
    isError: sharedFilesError,
    isFetchNextPageError: sharedFilesNextPageError,
    isFetching: sharedFilesFetching,
    isFetchingNextPage: sharedFilesFetchingNextPage,
    isLoading: sharedFilesLoading,
    refetch: refetchSharedFiles,
  } = sharedFilesQuery;
  const sharedFileItems = useMemo(
    () => sharedFilePages?.pages.flatMap((page) => page.shares) ?? [],
    [sharedFilePages],
  );

  useEffect(() => {
    if (
      !sharedOnly ||
      !hasMoreSharedFiles ||
      sharedFilesFetching ||
      sharedFilesNextPageError
    ) {
      return;
    }
    void fetchNextSharedFiles();
  }, [
    fetchNextSharedFiles,
    hasMoreSharedFiles,
    sharedFilesFetching,
    sharedFilesNextPageError,
    sharedOnly,
  ]);

  const sharedFilterError =
    sharedOnly && (sharedFilesError || sharedFilesNextPageError);
  const sharedFilterLoading =
    sharedOnly &&
    !sharedFilterError &&
    (sharedFilesLoading ||
      sharedFilesFetchingNextPage ||
      hasMoreSharedFiles === true);
  const sharedFilterReady =
    sharedOnly && !sharedFilterLoading && !sharedFilterError;





  const [focusedDir, setFocusedDir] = useState<string | null>(null);
  const uploadDir = useMemo(() => {
    if (sharedOnly) return ROOT;
    if (focusedDir) return focusedDir;
    if (selectedPath) return dirOf(selectedPath);
    return ROOT;
  }, [focusedDir, selectedPath, sharedOnly]);

  const uploadDirLabel = uploadDir.startsWith(SBX)
    ? sandboxIdParts(uploadDir).path
    : uploadDir;



  const expandedList = useMemo(
    () =>
      sharedOnly
        ? []
        : Array.from(expanded).filter((id) => !id.startsWith(SBX)).sort(),
    [expanded, sharedOnly],
  );
  const sbxDirs = useMemo(
    () =>
      sharedOnly
        ? []
        : Array.from(expanded)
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
    [expanded, sharedOnly],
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





  const dirQueriesKey = dirQueries.map((q) => q.dataUpdatedAt).join("|");
  const entriesByDir = useMemo(() => {
    const map = new Map<string, WorkspaceFileEntry[]>();
    expandedList.forEach((dir, i) => {
      const data = dirQueries[i]?.data;
      if (data) map.set(dir, data.entries);
    });
    return map;
  }, [expandedList, dirQueriesKey]);


  const sandboxList = useSandboxList({ poll: false });
  const { data: projects = [] } = useProjects(true);




  const projectNames = useMemo(() => projectNameById(projects), [projects]);
  const sharedTreeModel = useMemo(
    () => buildWorkspaceSharedTree(sharedFileItems, projectNames),
    [projectNames, sharedFileItems],
  );
  const sharedPathSet = useMemo(
    () => new Set(sharedTreeModel.sharesByPath.keys()),
    [sharedTreeModel.sharesByPath],
  );
  const selectedPathInView =
    sharedOnly &&
    (!sharedFilterReady ||
      !selectedPath ||
      !sharedPathSet.has(selectedPath))
      ? null
      : selectedPath;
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


          mounted: expanded.has(id) || sbxEntriesByDirId.has(id),
          children: expanded.has(id)
            ? buildSandboxTree(id, sbxEntriesByDirId, expanded)
            : [],
        };
      }),
    [sandboxList.data, projects, sbxEntriesByDirId, expanded],
  );
  const treeData = useMemo<ArboristNode[]>(
    () => (sharedOnly ? sharedTreeModel.tree : [...wsTree, ...diskTree]),
    [diskTree, sharedOnly, sharedTreeModel.tree, wsTree],
  );

  const rootLoading = dirQueries[0]?.isLoading ?? false;
  const rootError = dirQueries[0]?.isError ?? false;

  const del = useDeleteWorkspaceFile();
  const billingUsage = useBillingUsage();
  const mkdir = useMkdirWorkspace();
  const mv = useMvWorkspace();
  const share = useShareWorkspaceFile();
  const stopSharing = useStopSharingWorkspaceFile();
  const sbxMkdir = useSandboxMkdir();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [uploadConflict, setUploadConflict] =
    useState<WorkspaceUploadConflict>("overwrite");

  function handleNewFolder() {
    if (sharedOnly || mkdir.isPending) return;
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



    setExpanded((prev) => {
      const next = new Set(prev);
      for (const id of prev) {
        if (id === node.id || id.startsWith(`${node.id}/`)) next.delete(id);
      }
      return next;
    });
    if (selectedPath?.startsWith(node.id)) setSelectedPath(null);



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
    if (node.id.startsWith(SBX)) return;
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
    if (sharedOnly || files.length === 0) return;
    const violation = getWorkspaceUploadLimitViolationForFiles(
      files,
      uploadDir.startsWith(SBX)
        ?

          UNBOUNDED_UPLOAD_LIMITS
        : billingUsage.data
          ? planUploadLimits(billingUsage.data.quotas)
          : undefined,
    );
    if (violation) {
      toast.error(formatWorkspaceUploadLimitViolation(violation));
      return;
    }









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
    if (sharedOnly) return;
    if (!dragHasUploadFiles(e)) return;
    e.preventDefault();
    setDragDepth((depth) => depth + 1);
  }

  function handleUploadDragLeave(e: React.DragEvent) {
    if (sharedOnly) return;
    if (!dragHasUploadFiles(e)) return;
    e.preventDefault();
    setDragDepth((depth) => Math.max(0, depth - 1));
  }

  async function handleUploadDrop(e: React.DragEvent) {
    if (sharedOnly) return;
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

  function handleShare(path: string) {
    if (share.isPending || stopSharing.isPending) return;
    share.mutate(path, {
      onError: () => toast.error(t("workspace.shareFailed")),
      onSettled: () => share.reset(),
    });
  }

  function handleStopSharing(path: string) {
    if (stopSharing.isPending) return;
    if (!window.confirm(t("workspace.stopSharingConfirm"))) return;
    stopSharing.mutate(path, {
      onSuccess: () => {
        toast.success(t("workspace.stoppedSharing"));
        setSelectedPath((current) =>
          sharedOnly && current === path ? null : current,
        );
      },
      onError: () => toast.error(t("workspace.stopSharingFailed")),
    });
  }

  const globQuery = useWorkspaceGlob(search, {
    enabled: searchActive && !sharedOnly,
  });
  const sharedSearchMatches = useMemo(
    () =>
      sharedOnly && searchActive
        ? filterWorkspaceSharedFiles(sharedFileItems, search)
        : [],
    [search, searchActive, sharedFileItems, sharedOnly],
  );


  useEffect(() => {
    if (search.length === 0) {
      setSearchActive(false);
      return;
    }
    setSearchActive(false);
    const handle = setTimeout(() => setSearchActive(true), 300);
    return () => clearTimeout(handle);
  }, [search]);



  const sbxSelected =
    selectedPathInView && selectedPathInView.startsWith(SBX)
      ? sandboxIdParts(selectedPathInView)
      : null;




  const selectedEntry = (() => {
    if (!selectedPathInView) return null;
    const siblings = sbxSelected
      ? sbxEntriesByDirId.get(dirOf(selectedPathInView))
      : entriesByDir.get(dirOf(selectedPathInView));
    const targetPath = sbxSelected ? sbxSelected.path : selectedPathInView;
    return siblings?.find((e) => e.path === targetPath) ?? null;
  })();
  const selectedSharedFile =
    sharedOnly && selectedPathInView
      ? sharedTreeModel.sharesByPath.get(selectedPathInView)
      : undefined;
  const selectedIsFile = selectedSharedFile
    ? true
    : selectedEntry?.type === "file";
  const selectedSize =
    selectedSharedFile?.fileSize ?? selectedEntry?.size ?? null;
  const fileShare = useWorkspaceFileShare(
    !sbxSelected && selectedIsFile ? selectedPathInView : null,
  );


  const previewOversize =
    selectedSize != null && selectedSize > FILE_PREVIEW_MAX_BYTES;
  const previewWantsText =
    !!selectedPathInView &&
    !previewOversize &&
    previewNeedsTextContent(sbxSelected?.path ?? selectedPathInView, {
      platform: "web",
    });
  const fileQuery = useWorkspaceFile(
    sbxSelected || !previewWantsText ? null : selectedPathInView,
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
    qc.invalidateQueries({ queryKey: workspaceFileSharesKey });
  }




  const initialOpenState = useMemo(() => {
    const m: Record<string, boolean> = {};
    const directories = sharedOnly
      ? sharedTreeModel.directoryPaths
      : expanded;
    for (const dir of directories) m[dir] = true;
    return m;
  }, [expanded, sharedOnly, sharedTreeModel.directoryPaths]);
  function handleSharedOnlyToggle() {
    const next = !sharedOnly;
    if (next) {
      setFocusedDir(null);
      setDragDepth(0);
    } else if (selectedPath && sharedPathSet.has(selectedPath)) {
      setFocusedDir(dirOf(selectedPath));
      setExpanded((prev) => {
        const expandedWithAncestors = new Set(prev);
        let current = dirOf(selectedPath);
        while (true) {
          expandedWithAncestors.add(current);
          if (current === ROOT) break;
          current = dirOf(current);
        }
        return expandedWithAncestors;
      });
    } else if (sharedFilterReady) {
      setSelectedPath(null);
    }
    setSharedOnly(next);
  }

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={sharedOnly ? undefined : handleUploadDragEnter}
      onDragOver={sharedOnly ? undefined : preventUploadDragOver}
      onDragLeave={sharedOnly ? undefined : handleUploadDragLeave}
      onDrop={
        sharedOnly
          ? undefined
          : (event) => {
              void handleUploadDrop(event);
            }
      }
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
            variant={sharedOnly ? "secondary" : "outline"}
            size="sm"
            aria-pressed={sharedOnly}
            onClick={handleSharedOnlyToggle}
          >
            {sharedOnly && sharedFilesFetching ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <Share2 className="mr-1.5 size-3.5" />
            )}
            {t("workspace.shareFilter.sharedOnly")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleNewFolder}
            disabled={sharedOnly || mkdir.isPending}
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
                  disabled={sharedOnly}
                />
              }
            >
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
            disabled={sharedOnly}
            className="hidden"
            aria-label={t("workspace.uploadFile")}
            onChange={(e) => {
              const list = e.target.files;
              if (!list) return;
              handleUpload(Array.from(list));

              e.target.value = "";
            }}
          />
          <input
            ref={setDirectoryInputRef}
            type="file"
            multiple
            disabled={sharedOnly}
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
          {sharedFilterLoading ? (
            <div
              className="flex flex-1 items-center justify-center px-4 text-center text-xs text-muted-foreground"
              role="status"
            >
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              {t("workspace.shareFilter.loading")}
            </div>
          ) : sharedFilterError ? (
            <div
              className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-destructive"
              role="alert"
            >
              <span>{t("workspace.shareFilter.loadFailed")}</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  void (sharedFilesNextPageError
                    ? fetchNextSharedFiles()
                    : refetchSharedFiles())
                }
              >
                <RefreshCw className="size-3" />
                {t("workspace.shareStatus.retry")}
              </Button>
            </div>
          ) : searchActive ? (
            <SearchResults
              query={sharedOnly ? undefined : globQuery}
              localMatches={sharedOnly ? sharedSearchMatches : undefined}
              selectedPath={selectedPathInView}
              onSelect={(path) => {
                setSelectedPath(path);
                if (sharedOnly) return;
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
          ) : !sharedOnly && rootLoading ? (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              …
            </div>
          ) : !sharedOnly && rootError ? (
            <div className="flex flex-1 items-center justify-center text-xs text-destructive">
              {t("workspace.loadError")}
            </div>
          ) : treeData.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-4 text-center text-xs italic text-muted-foreground/70">
              {t(
                sharedOnly
                  ? "workspace.shareFilter.empty"
                  : "workspace.empty",
              )}
            </div>
          ) : (
            <WorkspaceTree
              data={treeData}
              initialOpenState={initialOpenState}
              sharedOnly={sharedOnly}
              selectedPath={selectedPathInView}
              focusedDir={focusedDir}
              onToggleDir={(id) => {
                if (sharedOnly) return;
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
          {selectedPathInView && sbxSelected ? (


            <FileViewer
              path={sbxSelected.path}
              query={sbxFileQuery}
              oversize={previewOversize}
              bytesSrc={sandboxBytesUrlFor(selectedPathInView)}
              onClose={() => setSelectedPath(null)}
            />
          ) : selectedPathInView ? (
            <FileViewer
              shareQuery={fileShare}
              path={selectedPathInView}
              query={fileQuery}
              oversize={previewOversize}
              bytesSrc={bytesUrlFor(selectedPathInView)}
              resolveMarkdownHref={(href, currentPath) =>
                createWorkspaceMarkdownHrefResolver(currentPath)(href)
              }
              onClose={() => setSelectedPath(null)}
              onShare={
                selectedIsFile
                  ? () => void handleShare(selectedPathInView)
                  : undefined
              }
              onStopSharing={
                selectedIsFile
                  ? () => handleStopSharing(selectedPathInView)
                  : undefined
              }
              sharing={share.isPending}
              stoppingSharing={stopSharing.isPending}
              onDelete={() => {
                if (del.isPending) return;
                if (!window.confirm(t("workspace.deleteConfirm"))) return;
                del.mutate(
                  { path: selectedPathInView },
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
  sharedOnly: boolean;
  selectedPath: string | null;
  focusedDir: string | null;
  onToggleDir: (id: string) => void;
  onSelectFile: (path: string) => void;

  onMove: (src: string, dest: string) => Promise<void> | void;
  onDelete: (node: ArboristNode) => void;
  onCopyPath: (node: ArboristNode) => void;
  onDownload: (node: ArboristNode) => void;
  onUnmount: (node: ArboristNode) => void;
}

function WorkspaceTree({
  data,
  initialOpenState,
  sharedOnly,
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

  return (
    <div ref={containerRef} className="min-h-0 flex-1">
      <Tree<ArboristNode>
        key={sharedOnly ? "shared" : "all"}
        data={data}
        initialOpenState={initialOpenState}
        width={size.width}
        height={size.height}
        rowHeight={26}
        indent={14}
        openByDefault={sharedOnly}
        disableMultiSelection


        onToggle={(id) => {
          onToggleDir(id);
        }}
        onActivate={(node) => {
          if (node.data.type === "file" || node.data.type === "symlink") {
            onSelectFile(node.data.id);
          }
        }}


        disableDrag={(data) => sharedOnly || data.id.startsWith(SBX)}
        disableEdit={(data) => sharedOnly || data.id.startsWith(SBX)}
        onRename={({ id, name }) => {
          const dest = `${stripTrailingSlash(dirOf(id))}/${name}`;
          if (dest !== id) onMove(id, dest);
        }}



        onMove={({ dragIds, parentId }) => {
          const parent = parentId == null ? "" : stripTrailingSlash(parentId);




          void Promise.all(
            dragIds.map((dragId) => {
              const basename = dragId.split("/").pop() ?? "";
              return onMove(dragId, `${parent}/${basename}`);
            }),
          );
        }}


        disableDrop={({ parentNode, dragNodes }) =>
          sharedOnly ||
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
            sharedOnly={sharedOnly}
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
  sharedOnly,
  selectedPath,
  focusedDir,
  onDelete,
  onCopyPath,
  onDownload,
  onUnmount,
}: NodeRendererProps<ArboristNode> & {
  sharedOnly: boolean;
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
        {!isSandbox && (
          <>
            <RowButton
              label={t("workspace.copyPath")}
              onClick={() => onCopyPath(node.data)}
            >
              <FileCode className="h-3 w-3" />
            </RowButton>
            {(!sharedOnly || !isDir) && (
              <RowButton
                label={
                  isDir ? t("workspace.deleteDir") : t("workspace.delete")
                }
                destructive
                onClick={() => onDelete(node.data)}
              >
                <Trash2 className="h-3 w-3" />
              </RowButton>
            )}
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
  localMatches,
  selectedPath,
  onSelect,
}: {
  query?: ReturnType<typeof useWorkspaceGlob>;
  localMatches?: readonly { path: string }[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
}) {
  const { t } = useI18n();
  if (query?.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
        …
      </div>
    );
  }
  if (query?.isError) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 text-center text-xs text-destructive">
        {t("workspace.loadError")}
      </div>
    );
  }
  const matches = localMatches ?? query?.data?.matches ?? [];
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
      {query?.data?.truncated && (
        <p className="px-3 py-2 text-[11px] italic text-muted-foreground/70">
          {t("workspace.search.truncated")}
        </p>
      )}
    </div>
  );
}
