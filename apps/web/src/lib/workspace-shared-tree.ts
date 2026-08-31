import { workspaceSegmentLabel } from "@liaoran/shared/files/workspace-display";
import type { WorkspaceFileShareListItem } from "@/hooks/use-workspace-files";

export interface SharedWorkspaceTreeNode {
  id: string;
  name: string;
  type: "file" | "directory";
  size: number;
  mimeType: undefined;
  children?: SharedWorkspaceTreeNode[];
}

export interface SharedWorkspaceTreeModel {
  tree: SharedWorkspaceTreeNode[];
  directoryPaths: Set<string>;
  sharesByPath: Map<string, WorkspaceFileShareListItem>;
}

interface SharedPathBranch {
  path: string;
  segment: string;
  children: Map<string, SharedPathBranch>;
  share?: WorkspaceFileShareListItem;
}

const GLOB_META = /[*?[\]]/;

function escapeRegExp(value: string): string {
  return value.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

function globRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/^\/+/, "");
  let source = "^";

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!;
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        while (normalized[index + 1] === "*") index += 1;
        if (normalized[index + 1] === "/") {
          source += "(?:.*/)?";
          index += 1;
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    if (char === "[") {
      const closeIndex = normalized.indexOf("]", index + 1);
      if (closeIndex > index + 1) {
        let content = normalized.slice(index + 1, closeIndex);
        const negated = content.startsWith("!");
        if (negated) content = content.slice(1);
        source += `[${negated ? "^" : ""}${content.replace(/\\/g, "\\\\")}]`;
        index = closeIndex;
        continue;
      }
    }
    source += escapeRegExp(char);
  }

  try {
    return new RegExp(`${source}$`);
  } catch {
    return new RegExp(`^${escapeRegExp(normalized)}$`);
  }
}

export function filterWorkspaceSharedFiles(
  shares: readonly WorkspaceFileShareListItem[],
  query: string,
): WorkspaceFileShareListItem[] {
  if (!GLOB_META.test(query)) {
    const needle = query.toLowerCase();
    return shares.filter((share) => share.path.toLowerCase().includes(needle));
  }

  const matches = globRegExp(query);
  return shares.filter((share) => matches.test(share.path.replace(/^\/+/, "")));
}

function branchToNodes(
  branch: SharedPathBranch,
  projectNames?: ReadonlyMap<string, string>,
): SharedWorkspaceTreeNode[] {
  return Array.from(branch.children.values())
    .toSorted((a, b) => {
      const aIsDirectory = a.children.size > 0;
      const bIsDirectory = b.children.size > 0;
      if (aIsDirectory !== bIsDirectory) return aIsDirectory ? -1 : 1;
      return a.segment.localeCompare(b.segment);
    })
    .map((child) => {
      if (child.children.size === 0 && child.share) {
        return {
          id: child.share.path,
          name: child.segment,
          type: "file" as const,
          size: child.share.fileSize,
          mimeType: undefined,
        };
      }

      const segments = child.path.slice(1).split("/");
      return {
        id: child.path,
        name: workspaceSegmentLabel(
          segments,
          segments.length - 1,
          projectNames,
        ),
        type: "directory" as const,
        size: 0,
        mimeType: undefined,
        children: branchToNodes(child, projectNames),
      };
    });
}

export function buildWorkspaceSharedTree(
  shares: readonly WorkspaceFileShareListItem[],
  projectNames?: ReadonlyMap<string, string>,
): SharedWorkspaceTreeModel {
  const root: SharedPathBranch = {
    path: "/",
    segment: "",
    children: new Map(),
  };
  const directoryPaths = new Set<string>();
  const sharesByPath = new Map<string, WorkspaceFileShareListItem>();

  for (const share of shares) {
    if (!share.path.startsWith("/") || share.path === "/") continue;
    const segments = share.path.split("/").filter(Boolean);
    if (segments.length === 0 || sharesByPath.has(share.path)) continue;
    sharesByPath.set(share.path, share);

    let branch = root;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]!;
      const path = `/${segments.slice(0, index + 1).join("/")}`;
      let child = branch.children.get(segment);
      if (!child) {
        child = { path, segment, children: new Map() };
        branch.children.set(segment, child);
      }
      if (index === segments.length - 1) {
        child.share = share;
      } else {
        directoryPaths.add(path);
      }
      branch = child;
    }
  }

  return {
    tree: branchToNodes(root, projectNames),
    directoryPaths,
    sharesByPath,
  };
}
