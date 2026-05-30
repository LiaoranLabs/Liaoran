import { sanitizeUploadFilename } from "./filename";

export function buildWorkspaceUploadPath(input: {
  dir: string;
  relativePath?: string | null;
  fallbackName: string;
}): string {
  const dir = input.dir.length > 1 && input.dir.endsWith("/")
    ? input.dir.slice(0, -1)
    : input.dir;
  const relative = sanitizeUploadRelativePath(
    input.relativePath,
    input.fallbackName,
  );
  return dir === "/" ? `/${relative}` : `${dir}/${relative}`;
}

export function parentDirForUploadPath(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}

function sanitizeUploadRelativePath(
  relativePath: string | null | undefined,
  fallbackName: string,
): string {
  const raw = relativePath?.trim() || fallbackName;
  const segments = raw
    .split(/[\\/]+/)
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .map((segment) => sanitizeUploadFilename(segment))
    .filter(Boolean);

  if (segments.length > 0) return segments.join("/");
  return sanitizeUploadFilename(fallbackName);
}
