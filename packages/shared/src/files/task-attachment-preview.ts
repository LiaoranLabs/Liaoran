import {
  classifyFilePreview,
  type FilePreviewPlatform,
} from "./file-preview.ts";

export interface AttachmentPreviewCoordinates {
  mimeType?: string;
  path?: string;
  title?: string;
  uri?: string;
}

// `/workspace?path=…` deep links are the canonical attachment location;
// legacy records may carry only a bare `path`.
function canonicalWorkspacePath(uri: string | undefined): string | null {
  if (!uri?.startsWith("/workspace?")) return null;

  const pathParam = uri
    .slice("/workspace?".length)
    .split("&")
    .find((part) => part.startsWith("path="));
  if (!pathParam) return null;

  try {
    const path = decodeURIComponent(pathParam.slice("path=".length));
    return path.startsWith("/") ? path : null;
  } catch {
    return null;
  }
}

/**
 * Prefer the canonical workspace deep link over legacy path metadata. Only
 * rooted paths are usable by the workspace viewer and bytes route, so a
 * non-rooted legacy `path` resolves to null on every platform.
 */
export function resolveAttachmentWorkspacePath(
  attachment: AttachmentPreviewCoordinates,
): string | null {
  const canonicalPath = canonicalWorkspacePath(attachment.uri);
  if (canonicalPath) return canonicalPath;
  return attachment.path?.startsWith("/") ? attachment.path : null;
}

/**
 * Only workspace-backed images can be rendered through the protected bytes
 * route. MIME handles extensionless uploads; the path keeps older agent
 * attachments, which often lack MIME metadata, previewable.
 */
export function resolveAttachmentImagePreviewPath(
  attachment: AttachmentPreviewCoordinates,
  platform: FilePreviewPlatform,
): string | null {
  const workspacePath = resolveAttachmentWorkspacePath(attachment);
  if (!workspacePath) return null;

  return classifyFilePreview(workspacePath, attachment.mimeType, {
    platform,
  }) === "image"
    ? workspacePath
    : null;
}

/**
 * URL for the protected workspace bytes route. Web callers stay same-origin
 * relative; native callers pass the cloud origin as `baseUrl`. `version`
 * busts client caches when the underlying file changes.
 */
export function attachmentImageBytesUrl(
  workspacePath: string,
  options?: { version?: string; baseUrl?: string },
): string {
  const base = options?.baseUrl ? options.baseUrl.replace(/\/$/, "") : "";
  const url = `${base}/api/workspace/file/bytes?path=${encodeURIComponent(
    workspacePath,
  )}`;
  return options?.version
    ? `${url}&v=${encodeURIComponent(options.version)}`
    : url;
}
