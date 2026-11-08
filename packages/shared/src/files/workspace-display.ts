export const WORKSPACE_ROOT = "/workspace";
export const WORKSPACE_PROJECTS_DIR = `${WORKSPACE_ROOT}/projects`;

export function projectNameById(
  projects: ReadonlyArray<{ id: string; name: string }>,
): Map<string, string> {
  return new Map(projects.map((p) => [p.id, p.name]));
}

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

export function workspaceSegmentLabel(
  segments: readonly string[],
  idx: number,
  names: ReadonlyMap<string, string> | undefined,
): string {
  const seg = segments[idx] ?? "";
  if (`/${segments.slice(0, idx).join("/")}` === WORKSPACE_PROJECTS_DIR) {
    return names?.get(seg) ?? seg;
  }
  return seg;
}

export function workspaceDisplayPath(
  path: string,
  names: ReadonlyMap<string, string> | undefined,
): string {
  const match = path.match(/^\/workspace\/projects\/([^/]+)(\/.*)?$/);
  if (!match) return path;
  const name = names?.get(match[1]);
  return name ? `${WORKSPACE_PROJECTS_DIR}/${name}${match[2] ?? ""}` : path;
}
