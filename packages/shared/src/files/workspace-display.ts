/**
 * Display helpers for the workspace file explorer. Project workspace
 * dirs are keyed by projectId (/projects/<id>) — these helpers map the
 * raw id segment to the project's display name for rendering only;
 * real paths stay untouched, so navigation and deletes keep working.
 */

export const WORKSPACE_PROJECTS_DIR = "/projects";

export function projectNameById(
  projects: ReadonlyArray<{ id: string; name: string }>,
): Map<string, string> {
  return new Map(projects.map((p) => [p.id, p.name]));
}

/**
 * Display name for a listing entry: directories directly under
 * /projects render the project name; everything else keeps entry.name.
 */
export function workspaceEntryDisplayName(
  dir: string,
  entry: { type: string; name: string },
  names: ReadonlyMap<string, string> | undefined,
): string {
  if (dir === WORKSPACE_PROJECTS_DIR && entry.type === "directory") {
    return names?.get(entry.name) ?? entry.name;
  }
  return entry.name;
}

/** Breadcrumb label for segment `idx` of a workspace dir split on "/". */
export function workspaceSegmentLabel(
  segments: readonly string[],
  idx: number,
  names: ReadonlyMap<string, string> | undefined,
): string {
  const seg = segments[idx] ?? "";
  if (idx === 1 && segments[0] === "projects") {
    return names?.get(seg) ?? seg;
  }
  return seg;
}

/** Rewrites /projects/<id>/… to /projects/<name>/… for display. */
export function workspaceDisplayPath(
  path: string,
  names: ReadonlyMap<string, string> | undefined,
): string {
  const match = path.match(/^\/projects\/([^/]+)(\/.*)?$/);
  if (!match) return path;
  const name = names?.get(match[1]);
  return name ? `${WORKSPACE_PROJECTS_DIR}/${name}${match[2] ?? ""}` : path;
}
