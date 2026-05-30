import { dirOf } from "@/lib/workspace-paths";

export type MarkdownHrefResolver = (href: string) => string | undefined;

function isExternalHref(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//");
}

function decodePathHref(href: string): string {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
}

function normalizeAbsolutePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function resolveRelativeWorkspacePath(
  currentPath: string,
  href: string,
): string | null {
  if (
    !href ||
    href.startsWith("/") ||
    href.startsWith("#") ||
    href.startsWith("?") ||
    isExternalHref(href)
  ) {
    return null;
  }

  const hashIndex = href.indexOf("#");
  const pathPart = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  if (!pathPart) return null;

  return normalizeAbsolutePath(
    `${dirOf(currentPath)}/${decodePathHref(pathPart)}`,
  );
}

export function createWorkspaceMarkdownHrefResolver(
  currentPath: string,
): MarkdownHrefResolver {
  return (href) => {
    const targetPath = resolveRelativeWorkspacePath(currentPath, href);
    if (!targetPath) return href;
    return `/workspace?path=${encodeURIComponent(targetPath)}`;
  };
}

export function createProjectMarkdownHrefResolver(
  projectId: string,
  currentPath: string,
): MarkdownHrefResolver {
  return (href) => {
    const targetPath = resolveRelativeWorkspacePath(currentPath, href);
    if (!targetPath) return href;
    return `/projects/${projectId}?file=${encodeURIComponent(targetPath)}`;
  };
}
