import { WORKSPACE_PROJECTS_DIR } from "@liaoran/shared/files/workspace-display";

export function projectDirFor(projectId: string): string {
  return `${WORKSPACE_PROJECTS_DIR}/${projectId}`;
}

export function assertAbsolutePath(path: string, op: string): void {
  if (!path.startsWith("/")) {
    throw new Error(
      `EINVAL: ${op} requires an absolute path starting with '/'; got ${JSON.stringify(path)}`,
    );
  }
}

export function withTrailingSlash(path: string): string {
  return path.endsWith("/") ? path : `${path}/`;
}

export function resolveProjectPath(
  projectWorkspacePath: string,
  path: string,
): string {
  const prefix = withTrailingSlash(projectWorkspacePath);
  if (path.startsWith(prefix)) return path;
  const trimmed = path.replace(/^\/+/, "");
  return `${prefix}${trimmed}`;
}
