import { formatByteSize } from "@liaoran/shared";
import {
  getWorkspaceUploadLimitViolation,
  WORKSPACE_UPLOAD_MAX_DEPTH,
  WORKSPACE_UPLOAD_MAX_FILE_BYTES,
  WORKSPACE_UPLOAD_MAX_FILES,
  WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS,
  WORKSPACE_UPLOAD_MAX_REQUEST_BYTES,
  WORKSPACE_UPLOAD_MAX_TOTAL_BYTES,
  type WorkspaceUploadConflict,
  type WorkspaceUploadLimitCandidate,
  type WorkspaceUploadLimitViolation,
} from "@liaoran/shared/files/workspace-upload";
import { buildWorkspaceUploadPath } from "./workspace-upload-path";

export const MAX_UPLOAD_FILES = WORKSPACE_UPLOAD_MAX_FILES;
export const MAX_UPLOAD_FILE_BYTES = WORKSPACE_UPLOAD_MAX_FILE_BYTES;
export const MAX_UPLOAD_TOTAL_BYTES = WORKSPACE_UPLOAD_MAX_TOTAL_BYTES;
export const MAX_UPLOAD_REQUEST_BYTES = WORKSPACE_UPLOAD_MAX_REQUEST_BYTES;
export const MAX_UPLOAD_DEPTH = WORKSPACE_UPLOAD_MAX_DEPTH;
export const MAX_UPLOAD_RELATIVE_PATH_CHARS =
  WORKSPACE_UPLOAD_MAX_RELATIVE_PATH_CHARS;

export type UploadConflictStrategy = WorkspaceUploadConflict;

export class WorkspaceUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceUploadError";
  }
}

export class WorkspaceUploadTooLargeError extends WorkspaceUploadError {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceUploadTooLargeError";
  }
}

export interface WorkspaceUploadPlanItem {
  id: string;
  file: File;
  relativePath: string;
  path: string;
}

export interface WorkspaceUploadPlan {
  conflict: UploadConflictStrategy;
  files: WorkspaceUploadPlanItem[];
  totalBytes: number;
}

interface UploadManifest {
  conflict?: unknown;
  files?: unknown;
}

interface UploadManifestFile {
  id?: unknown;
  relativePath?: unknown;
}

export function prepareWorkspaceUploadPlan(input: {
  dir: string;
  body: Record<string, unknown>;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}): WorkspaceUploadPlan {
  const manifest = parseManifest(input.body.manifest);
  const files = parseManifestFiles(manifest.files);
  if (files.length === 0) {
    throw new WorkspaceUploadError("No files in upload manifest.");
  }
  // Early-out: the count is a manifest-level check that doesn't need the
  // file parts present (the shared validator below re-checks it too, but
  // this avoids walking a huge manifest).
  if (files.length > MAX_UPLOAD_FILES) {
    throw new WorkspaceUploadError(
      `Too many files in upload: ${files.length} > ${MAX_UPLOAD_FILES}.`,
    );
  }

  const conflict = parseConflict(manifest.conflict);
  let totalBytes = 0;
  const seenIds = new Set<string>();
  const planFiles: WorkspaceUploadPlanItem[] = [];
  const candidates: WorkspaceUploadLimitCandidate[] = [];

  for (const item of files) {
    const id = parseManifestId(item.id);
    if (seenIds.has(id)) {
      throw new WorkspaceUploadError(`Duplicate upload file id "${id}".`);
    }
    seenIds.add(id);

    const file = input.body[`file:${id}`];
    if (!(file instanceof File)) {
      throw new WorkspaceUploadError(`Missing upload file field file:${id}.`);
    }

    const relativePath = resolveRelativePath(item.relativePath, file.name);
    totalBytes += file.size;
    candidates.push({ name: file.name, size: file.size, relativePath });
    planFiles.push({
      id,
      file,
      relativePath,
      path: buildWorkspaceUploadPath({
        dir: input.dir,
        relativePath,
        fallbackName: file.name,
      }),
    });
  }

  // Enforce per-file/total size and path length/depth via the same shared
  // validator the web runs for pre-flight, so client and server can't drift.
  const violation = getWorkspaceUploadLimitViolation(candidates, {
    maxFileBytes: input.maxFileBytes,
    maxTotalBytes: input.maxTotalBytes,
  });
  if (violation) throw violationToError(violation);

  return { conflict, files: planFiles, totalBytes };
}

function violationToError(
  violation: WorkspaceUploadLimitViolation,
): WorkspaceUploadError {
  switch (violation.code) {
    case "too_many_files":
      return new WorkspaceUploadError(
        `Too many files in upload: ${violation.count} > ${violation.max}.`,
      );
    case "file_too_large":
      return new WorkspaceUploadTooLargeError(
        `Upload file "${violation.name}" is too large: ${formatByteSize(violation.size)} > ${formatByteSize(violation.max)}.`,
      );
    case "total_too_large":
      return new WorkspaceUploadTooLargeError(
        `Upload payload is too large: ${formatByteSize(violation.size)} > ${formatByteSize(violation.max)}.`,
      );
    case "path_too_long":
      return new WorkspaceUploadError(
        `Upload relative path is too long: ${violation.length} > ${violation.max}.`,
      );
    case "path_too_deep":
      return new WorkspaceUploadError(
        `Upload relative path is too deep: ${violation.depth} > ${violation.max}.`,
      );
  }
}

export function assertWorkspaceUploadContentLength(
  contentLength: string | null | undefined,
  maxRequestBytes: number = MAX_UPLOAD_REQUEST_BYTES,
): void {
  const trimmed = contentLength?.trim() ?? "";
  if (trimmed === "") return;
  // Digits-only (the regex rules out signs/whitespace, so a negative
  // value can't slip through); reject anything too long to be a safe int.
  const declaredBytes = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(declaredBytes)) {
    throw new WorkspaceUploadError("Invalid upload Content-Length header.");
  }
  if (declaredBytes > maxRequestBytes) {
    throw new WorkspaceUploadTooLargeError(
      `Upload request is too large: ${formatByteSize(declaredBytes)} > ${formatByteSize(maxRequestBytes)}.`,
    );
  }
}

export function buildConflictRenamePath(path: string, attempt: number): string {
  const slash = path.lastIndexOf("/");
  const dir = slash <= 0 ? "" : path.slice(0, slash);
  const basename = slash <= 0 ? path.slice(1) : path.slice(slash + 1);
  const dot = basename.lastIndexOf(".");
  const hasExtension = dot > 0;
  const stem = hasExtension ? basename.slice(0, dot) : basename;
  const ext = hasExtension ? basename.slice(dot) : "";
  const renamed = `${stem} (${attempt})${ext}`;
  return dir ? `${dir}/${renamed}` : `/${renamed}`;
}

function parseManifest(value: unknown): UploadManifest {
  if (typeof value !== "string" || !value.trim()) {
    throw new WorkspaceUploadError("Upload manifest is required.");
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object") {
      throw new Error("manifest must be an object");
    }
    return parsed as UploadManifest;
  } catch (err) {
    throw new WorkspaceUploadError(
      `Invalid upload manifest: ${err instanceof Error ? err.message : String(err)}.`,
    );
  }
}

function parseManifestFiles(value: unknown): UploadManifestFile[] {
  if (!Array.isArray(value)) {
    throw new WorkspaceUploadError("Upload manifest files must be an array.");
  }
  return value as UploadManifestFile[];
}

function parseConflict(value: unknown): UploadConflictStrategy {
  if (value == null || value === "") return "overwrite";
  if (value === "overwrite" || value === "rename" || value === "skip") {
    return value;
  }
  throw new WorkspaceUploadError(
    `Invalid upload conflict strategy "${String(value)}".`,
  );
}

function parseManifestId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new WorkspaceUploadError(
      "Upload file id must be 1-64 URL-safe characters.",
    );
  }
  return value;
}

// Trim/fallback only — length and depth limits are enforced by the shared
// getWorkspaceUploadLimitViolation against the resolved relative path.
function resolveRelativePath(value: unknown, fallbackName: string): string {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : fallbackName;
}
