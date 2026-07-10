/** Parent directory of an upload target path — for recursive mkdir before
 *  the streaming write. Root and top-level paths map to "/". */
export function parentDirForUploadPath(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

/**
 * Mirror @cloudflare/shell's Workspace path normalization (its internal
 * `normalizePath`) so the row we hand-write in putFileStreamToR2 matches
 * the path shell derives when it later stat/read/rm's the file. Without
 * this, a caller that passes `//a.txt` (e.g. joinPath("/", "a.txt")) gets
 * a row keyed `//a.txt` that normalized reads (`/a.txt`) can never find.
 * Collapses duplicate slashes, drops a trailing slash, resolves `.`/`..`.
 */
export function normalizeWorkspacePath(path: string): string {
  if (!path || path === "/") return "/";
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const parts = trimmed.split("/").filter((p) => p && p !== ".");
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === "..") resolved.pop();
    else resolved.push(part);
  }
  return `/${resolved.join("/")}`;
}
