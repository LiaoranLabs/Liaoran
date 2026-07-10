/**
 * Shared web↔cloud contract for workspace file uploads.
 *
 * How an upload handles a file that already exists at the target path:
 * - `overwrite` — replace the existing file (default)
 * - `rename`    — write under a non-colliding ` (n)` name
 * - `skip`      — leave the existing file, don't write
 */
export const WORKSPACE_UPLOAD_CONFLICTS = [
  "overwrite",
  "rename",
  "skip",
] as const;
export type WorkspaceUploadConflict = (typeof WORKSPACE_UPLOAD_CONFLICTS)[number];

export interface WorkspaceUploadLimits {
  maxFileBytes: number;
  maxTotalBytes: number;
}

/**
 * Upload limits for the streaming upload path (raw-body PUT): the plan's
 * own quota, no artificial cap. The Worker never buffers the file, so
 * memory isn't a bound; Cloudflare's per-request body limit is enforced
 * at the edge, and the DO re-checks quota before consuming the stream.
 */
export function planUploadLimits(quota: {
  maxFileBytes: number;
  workspaceBytes: number;
}): WorkspaceUploadLimits {
  return {
    maxFileBytes: quota.maxFileBytes,
    maxTotalBytes: quota.workspaceBytes,
  };
}

/**
 * Waives the client-side size pre-check entirely (keeps file-count / path
 * checks); the server quota is the real gate. For container / sandbox
 * files that carry no plan quota.
 */
export const UNBOUNDED_UPLOAD_LIMITS: WorkspaceUploadLimits = {
  maxFileBytes: Infinity,
  maxTotalBytes: Infinity,
};

// File-count cap per upload action (workspace page + skills directory
// upload). Sized for file-heavy skill directories with bundled
// references/assets; keeps one directory upload from fanning out into an
// unbounded number of streaming requests.
export const WORKSPACE_UPLOAD_MAX_FILES = 2000;
/**
 * Hard per-file ceiling enforced in the client pre-flight. EVERY upload
 * (workspace PUT /file/bytes and sandbox upload) flows through a Worker, so
 * a single file above Cloudflare's per-request body limit (100 MB on
 * Free/Pro) 413s at the edge no matter the plan quota. Reject it up front
 * with a clean error instead — this caps whatever per-file limit a caller
 * supplies, plan-quota or unbounded alike.
 */
export const WORKSPACE_UPLOAD_EDGE_MAX_FILE_BYTES = 100 * 1024 * 1024;
export const WORKSPACE_UPLOAD_MAX_DEPTH = 32;
export const WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS = 1024;

/**
 * The streaming-upload wire format (path + query) in ONE place — the
 * endpoint and its `path`/`conflict` params are a client↔server contract
 * shared by web and mobile. Callers prefix their own origin (web uses it
 * relative; mobile prepends CLOUD_URL).
 */
export function workspaceUploadWirePath(
  path: string,
  conflict: WorkspaceUploadConflict,
): string {
  return `/api/workspace/file/bytes?path=${encodeURIComponent(path)}&conflict=${conflict}`;
}

export type WorkspaceUploadLimitViolation =
  | {
      code: "too_many_files";
      count: number;
      max: number;
    }
  | {
      code: "file_too_large";
      name: string;
      size: number;
      max: number;
    }
  | {
      code: "total_too_large";
      size: number;
      max: number;
    }
  | {
      code: "path_too_deep";
      name: string;
      depth: number;
      max: number;
    }
  | {
      code: "path_too_long";
      name: string;
      length: number;
      max: number;
    };

export interface WorkspaceUploadLimitCandidate {
  name: string;
  size: number;
  relativePath: string;
}

export interface WorkspaceUploadLimitOptions {
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

/**
 * Single-path shape rule (length + depth) — shared by the client
 * pre-flight (per relative path) and the server's PUT /file/bytes choke
 * point (per absolute workspace path), so the two can't drift.
 */
export function getWorkspacePathShapeViolation(
  path: string,
):
  | { code: "path_too_long"; length: number; max: number }
  | { code: "path_too_deep"; depth: number; max: number }
  | null {
  if (path.length > WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS) {
    return {
      code: "path_too_long",
      length: path.length,
      max: WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS,
    };
  }
  const depth = path.split(/[\\/]+/).filter(Boolean).length;
  if (depth > WORKSPACE_UPLOAD_MAX_DEPTH) {
    return { code: "path_too_deep", depth, max: WORKSPACE_UPLOAD_MAX_DEPTH };
  }
  return null;
}

export function getWorkspaceUploadLimitViolation(
  files: WorkspaceUploadLimitCandidate[],
  options: WorkspaceUploadLimitOptions = {},
): WorkspaceUploadLimitViolation | null {
  // The edge body limit is a hard ceiling on every path, so clamp whatever
  // the caller supplies (plan quota or UNBOUNDED_UPLOAD_LIMITS) down to it.
  const maxFileBytes = Math.min(
    options.maxFileBytes ?? Infinity,
    WORKSPACE_UPLOAD_EDGE_MAX_FILE_BYTES,
  );
  const maxTotalBytes = options.maxTotalBytes ?? Infinity;

  if (files.length > WORKSPACE_UPLOAD_MAX_FILES) {
    return {
      code: "too_many_files",
      count: files.length,
      max: WORKSPACE_UPLOAD_MAX_FILES,
    };
  }

  let totalBytes = 0;
  for (const file of files) {
    if (file.size > maxFileBytes) {
      return {
        code: "file_too_large",
        name: file.name,
        size: file.size,
        max: maxFileBytes,
      };
    }

    totalBytes += file.size;
    if (totalBytes > maxTotalBytes) {
      return {
        code: "total_too_large",
        size: totalBytes,
        max: maxTotalBytes,
      };
    }

    const shape = getWorkspacePathShapeViolation(file.relativePath);
    if (shape) {
      return { ...shape, name: file.relativePath || file.name };
    }
  }

  return null;
}
