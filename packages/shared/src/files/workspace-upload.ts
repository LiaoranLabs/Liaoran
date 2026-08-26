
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


export function planUploadLimits(quota: {
  maxFileBytes: number;
  workspaceBytes: number;
}): WorkspaceUploadLimits {
  return {
    maxFileBytes: quota.maxFileBytes,
    maxTotalBytes: quota.workspaceBytes,
  };
}


export const UNBOUNDED_UPLOAD_LIMITS: WorkspaceUploadLimits = {
  maxFileBytes: Infinity,
  maxTotalBytes: Infinity,
};





export const WORKSPACE_UPLOAD_MAX_FILES = 2000;

export const WORKSPACE_UPLOAD_EDGE_MAX_FILE_BYTES = 100 * 1024 * 1024;
export const WORKSPACE_UPLOAD_MAX_DEPTH = 32;
export const WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS = 1024;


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
