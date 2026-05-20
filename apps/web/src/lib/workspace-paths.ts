/** Parent directory of an absolute workspace path. Root maps to root. */
export function dirOf(path: string): string {
  if (path === "/") return "/";
  const idx = path.lastIndexOf("/");
  if (idx <= 0) return "/";
  return path.slice(0, idx) || "/";
}

export function stripTrailingSlash(path: string): string {
  return path.endsWith("/") && path.length > 1 ? path.slice(0, -1) : path;
}

/** Join a directory with a basename, normalizing the separator. */
export function joinPath(dir: string, name: string): string {
  return `${stripTrailingSlash(dir)}/${name}`;
}
