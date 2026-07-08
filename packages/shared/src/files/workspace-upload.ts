/**
 * Shared web↔cloud contract for workspace file uploads.
 *
 * How an upload handles a file that already exists at the target path:
 * - `overwrite` — replace the existing file (default)
 * - `rename`    — write under a non-colliding ` (n)` name
 * - `skip`      — leave the existing file, don't write
 */
export type WorkspaceUploadConflict = "overwrite" | "rename" | "skip";

export interface WorkspaceUploadLimits {
  maxFileBytes: number;
  maxTotalBytes: number;
}

/**
 * The upload limits actually enforced today, derived from a plan's quota.
 * The plan may advertise TB-scale limits, but a single upload request is
 * buffered in Worker memory and each file crosses a Worker↔DO boundary,
 * so both are clamped to the memory-safe total. Shared so the client
 * pre-flight and the server enforce (and report) the same numbers instead
 * of the client trusting the raw plan quota. Lifting this needs streaming
 * uploads straight to R2 (see WORKSPACE_UPLOAD_MAX_TOTAL_BYTES).
 */
export function effectiveWorkspaceUploadLimits(quota: {
  maxFileBytes: number;
  workspaceBytes: number;
}): WorkspaceUploadLimits {
  return {
    maxFileBytes: Math.min(quota.maxFileBytes, WORKSPACE_UPLOAD_MAX_TOTAL_BYTES),
    maxTotalBytes: Math.min(quota.workspaceBytes, WORKSPACE_UPLOAD_MAX_TOTAL_BYTES),
  };
}

// File-count cap per upload action (workspace page + skills directory
// upload; the cloud request parser enforces the same constant). Sized
// for file-heavy skill directories with bundled references/assets —
// the 100 MB total-bytes cap below is the guard that actually bounds
// the request; this one mainly keeps formdata part counts sane.
export const WORKSPACE_UPLOAD_MAX_FILES = 2000;
export const WORKSPACE_UPLOAD_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const WORKSPACE_UPLOAD_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
// Headroom over the byte total for multipart framing (manifest, part
// boundaries). A plan-aware request cap adds this to the plan's total.
export const WORKSPACE_UPLOAD_REQUEST_OVERHEAD_BYTES = 10 * 1024 * 1024;
export const WORKSPACE_UPLOAD_MAX_REQUEST_BYTES =
  WORKSPACE_UPLOAD_MAX_TOTAL_BYTES + WORKSPACE_UPLOAD_REQUEST_OVERHEAD_BYTES;
export const WORKSPACE_UPLOAD_MAX_DEPTH = 32;
export const WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS = 1024;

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

export function getWorkspaceUploadLimitViolation(
  files: WorkspaceUploadLimitCandidate[],
  options: WorkspaceUploadLimitOptions = {},
): WorkspaceUploadLimitViolation | null {
  const maxFileBytes =
    options.maxFileBytes ?? WORKSPACE_UPLOAD_MAX_FILE_BYTES;
  const maxTotalBytes =
    options.maxTotalBytes ?? WORKSPACE_UPLOAD_MAX_TOTAL_BYTES;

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

    if (file.relativePath.length > WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS) {
      return {
        code: "path_too_long",
        name: file.relativePath || file.name,
        length: file.relativePath.length,
        max: WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS,
      };
    }

    const depth = file.relativePath.split(/[\\/]+/).filter(Boolean).length;
    if (depth > WORKSPACE_UPLOAD_MAX_DEPTH) {
      return {
        code: "path_too_deep",
        name: file.relativePath || file.name,
        depth,
        max: WORKSPACE_UPLOAD_MAX_DEPTH,
      };
    }
  }

  return null;
}
