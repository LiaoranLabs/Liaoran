/**
 * Path helpers for the per-user UserWorkspace DO.
 *
 * The workspace is the unified shell-mounted disk that the user *and*
 * the agent both navigate. Both see the same paths — no translation
 * layer. A project's directory is whatever its default
 * `project_workspaces.path` row says: typically `/projects/<name>/`
 * but the user can move it anywhere, and the agent reads the same
 * path through the same shell.
 */

/**
 * Reject relative paths on write-side ops. Think's built-in `write`
 * tool computes the parent directory via a regex that misbehaves on
 * relative inputs — see UserWorkspace for the gory detail. The
 * absolute-path guard makes the buggy mkdir fail at step one rather
 * than leaving phantom "folder with bytes inside" rows.
 *
 * Read-side ops stay lenient; @cloudflare/shell.Workspace normalizes
 * them internally.
 */
export function assertAbsolutePath(path: string, op: string): void {
  if (!path.startsWith("/")) {
    throw new Error(
      `EINVAL: ${op} requires an absolute path starting with '/'; got ${JSON.stringify(path)}`,
    );
  }
}

/** Force a trailing slash so a prefix-match never half-matches a
 *  sibling directory (e.g. `/projects/foo` matching `/projects/foobar/x`). */
export function withTrailingSlash(path: string): string {
  return path.endsWith("/") ? path : `${path}/`;
}

/**
 * Idempotent project-path resolver. If `path` already lives under the
 * project's workspace prefix, return it as-is; otherwise treat `path`
 * as project-relative and prepend the prefix. Used by project file
 * routes — they accept paths from two callers: the browser-side file
 * viewer (sends project-relative `/foo.md`) and task-attachment links
 * (send absolute `/projects/<name>/foo.md`). Both must work.
 */
export function resolveProjectPath(
  projectWorkspacePath: string,
  path: string,
): string {
  const prefix = withTrailingSlash(projectWorkspacePath);
  if (path.startsWith(prefix)) return path;
  const trimmed = path.replace(/^\/+/, "");
  return `${prefix}${trimmed}`;
}
