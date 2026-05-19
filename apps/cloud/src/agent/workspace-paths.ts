/**
 * Path namespace for the user-level workspace DO. The DO accepts any
 * absolute path the agent asks for; this module is only about the
 * one path shape the system recognizes — `/projects/<projectId>/…` —
 * which surfaces in the project Files tab and which `onChange` uses
 * to route the `project.files-changed` WS broadcast.
 *
 * Everything else under `/` is agent territory: system doesn't read
 * it, doesn't auto-wipe it, doesn't inspect it. There is no
 * `scratchPath` helper because the `/scratch/<agentTaskId>/`
 * convention is delivered via prompt only, not enforced.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Build the absolute path for a file inside a project's namespace. */
export function projectPath(projectId: string, rel: string): string {
  const trimmed = rel.replace(/^\/+/, "");
  return `/projects/${projectId}/${trimmed}`;
}

export type ParsedPath =
  | { kind: "project"; projectId: string; rel: string }
  | null;

/**
 * Reject relative paths on write-side ops. Think's built-in `write`
 * tool computes the parent directory via a regex that misbehaves on
 * relative inputs — see ProjectWorkspace/UserWorkspace for the gory
 * detail. The absolute-path guard makes the buggy mkdir fail at step
 * one rather than leaving phantom "folder with bytes inside" rows.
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

/**
 * Idempotent project-path resolver. If `path` already starts with
 * `/projects/<projectId>/`, returns it as-is; otherwise builds the
 * absolute path. Used by the project file routes — they receive paths
 * from two callers: the file browser (sends project-relative `/foo.md`)
 * and the task-attachment links (send absolute `/projects/<id>/foo.md`,
 * built by attach_to_task). Both shapes must work.
 */
export function resolveProjectPath(projectId: string, path: string): string {
  const prefix = `/projects/${projectId}/`;
  return path.startsWith(prefix) ? path : projectPath(projectId, path);
}

/**
 * Recognize `/projects/<uuid>/<rel>` paths and break out their parts.
 * Returns null for any other shape — including paths that look close
 * but have a non-uuid second segment. Used by `UserWorkspace.onChange`
 * to decide whether a file event deserves a `project.files-changed`
 * broadcast.
 */
export function parsePath(absolute: string): ParsedPath {
  if (!absolute.startsWith("/projects/")) return null;
  const after = absolute.slice("/projects/".length);
  const slashIdx = after.indexOf("/");
  if (slashIdx < 0) return null;
  const projectId = after.slice(0, slashIdx);
  if (!UUID_RE.test(projectId)) return null;
  const rel = after.slice(slashIdx + 1);
  return { kind: "project", projectId, rel };
}
